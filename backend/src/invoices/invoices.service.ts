import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { CreateInvoiceDto } from './dto/create-invoice.dto';
import { AuditAction, EntityType, UserRole } from '@prisma/client';
import { AuditLoggerService } from '../audit-logs/audit-logger.service';
import * as ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';

type InvoiceStatus = 'PAID' | 'UNPAID' | 'OVERDUE';

@Injectable()
export class InvoicesService {
  constructor(
    private prisma: PrismaService,
    private auditLogger: AuditLoggerService,
  ) {}

  private calculateInvoiceStatus(invoice: any): InvoiceStatus {
    const totalPaid = invoice.payments.reduce((sum: number, payment: any) => {
      return sum + Number(payment.amountPaid) + Number(payment.extraAmount);
    }, 0);

    const invoiceAmount = Number(invoice.amount);

    if (totalPaid >= invoiceAmount) {
      return 'PAID';
    }

    const now = new Date();
    const dueDate = new Date(invoice.dueDate);

    if (dueDate < now && totalPaid < invoiceAmount) {
      return 'OVERDUE';
    }

    return 'UNPAID';
  }

  private generateInvoiceNumber(): string {
    const timestamp = Date.now();
    const random = Math.floor(Math.random() * 10000)
      .toString()
      .padStart(4, '0');
    return `INV-${timestamp}-${random}`;
  }

  private async enforcePosScope(clientPosId: string, currentUser: any, operation: string) {
    // WSP_ADMIN and SUB_ADMIN have full access (checked by capabilities)
    if (currentUser?.role === 'WSP_ADMIN' || currentUser?.role === 'SUB_ADMIN') {
      return; // No restriction
    }
    if (currentUser?.role === 'POS_MANAGER' && currentUser?.posId !== clientPosId) {
      throw new ForbiddenException(
        `You can only ${operation} invoices for clients in your POS`,
      );
    }
  }

  async create(createInvoiceDto: CreateInvoiceDto, currentUser: any) {
    // Validate client exists
    const client = await this.prisma.client.findUnique({
      where: { id: createInvoiceDto.clientId },
      include: {
        pos: true,
      },
    });

    if (!client) {
      throw new NotFoundException(`Client with ID ${createInvoiceDto.clientId} not found`);
    }

    // Enforce POS scope for POS_MANAGER (WSP_ADMIN/SUB_ADMIN have global access)
    await this.enforcePosScope(client.posId, currentUser, 'create');

    // Validate subscription if provided
    if (createInvoiceDto.subscriptionId) {
      const subscription = await this.prisma.subscription.findUnique({
        where: { id: createInvoiceDto.subscriptionId },
      });

      if (!subscription) {
        throw new NotFoundException(
          `Subscription with ID ${createInvoiceDto.subscriptionId} not found`,
        );
      }

      if (subscription.clientId !== createInvoiceDto.clientId) {
        throw new BadRequestException(
          'Subscription does not belong to the specified client',
        );
      }
    }

    // Validate dates
    const issueDate = new Date(createInvoiceDto.issueDate);
    const dueDate = new Date(createInvoiceDto.dueDate);

    if (issueDate > dueDate) {
      throw new BadRequestException('Issue date must be before or equal to due date');
    }

    // Generate unique invoice number
    let invoiceNumber: string;
    let attempts = 0;
    do {
      invoiceNumber = this.generateInvoiceNumber();
      const existing = await this.prisma.invoice.findUnique({
        where: { invoiceNumber },
      });
      if (!existing) break;
      attempts++;
      if (attempts > 10) {
        throw new ConflictException('Failed to generate unique invoice number');
      }
    } while (true);

    // Create invoice
    const invoice = await this.prisma.invoice.create({
      data: {
        clientId: createInvoiceDto.clientId,
        subscriptionId: createInvoiceDto.subscriptionId,
        invoiceNumber,
        amount: createInvoiceDto.amount,
        issueDate,
        dueDate,
        notes: createInvoiceDto.notes,
      },
      include: {
        client: {
          include: {
            pos: {
              select: {
                id: true,
                name: true,
                location: true,
              },
            },
          },
        },
        subscription: true,
        payments: true,
      },
    });

    // Calculate and attach status
    const status = this.calculateInvoiceStatus(invoice);

    // Audit log
    await this.auditLogger.log({
      context: {
        userId: currentUser.id,
        userRole: currentUser.role as UserRole,
        ipAddress: null,
        userAgent: null,
      },
      action: AuditAction.CREATE,
      entityType: EntityType.INVOICE,
      entityId: invoice.id,
      oldValues: null,
      newValues: {
        invoiceNumber: invoice.invoiceNumber,
        clientId: invoice.clientId,
        subscriptionId: invoice.subscriptionId,
        amount: invoice.amount,
        issueDate: invoice.issueDate,
        dueDate: invoice.dueDate,
      },
    });

    return { ...invoice, status };
  }

  async findAll(query: any, currentUser: any) {
    const whereClause: any = {};

    // Apply filters
    if (query.clientId) {
      whereClause.clientId = query.clientId;
    }

    if (query.subscriptionId) {
      whereClause.subscriptionId = query.subscriptionId;
    }

    // POS_MANAGER scope - restrict to their POS
    if (currentUser?.role === 'POS_MANAGER' && currentUser?.posId) {
      whereClause.client = {
        posId: currentUser.posId,
      };
    } else if (query.posId) {
      // WSP_ADMIN and SUB_ADMIN can filter by POS
      whereClause.client = {
        posId: query.posId,
      };
    }
    // WSP_ADMIN and SUB_ADMIN have full access if no posId filter

    // Fetch invoices
    const invoices = await this.prisma.invoice.findMany({
      where: whereClause,
      include: {
        client: {
          include: {
            pos: {
              select: {
                id: true,
                name: true,
                location: true,
              },
            },
          },
        },
        subscription: true,
        payments: {
          orderBy: {
            createdAt: 'desc',
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    // Calculate status for each invoice and filter by status if requested
    let result = invoices.map((invoice) => {
      const status = this.calculateInvoiceStatus(invoice);
      return { ...invoice, status };
    });

    // Filter by status if requested
    if (query.status) {
      result = result.filter((invoice) => invoice.status === query.status);
    }

    return result;
  }

  async findOne(id: string, currentUser: any) {
    const invoice = await this.prisma.invoice.findUnique({
      where: { id },
      include: {
        client: {
          include: {
            pos: {
              select: {
                id: true,
                name: true,
                location: true,
              },
            },
          },
        },
        subscription: true,
        payments: {
          orderBy: {
            createdAt: 'desc',
          },
        },
      },
    });

    if (!invoice) {
      throw new NotFoundException(`Invoice with ID ${id} not found`);
    }

    // Enforce RBAC
    await this.enforcePosScope(invoice.client.posId, currentUser, 'view');

    // Calculate and attach status
    const status = this.calculateInvoiceStatus(invoice);
    return { ...invoice, status };
  }

  async cancel(id: string, currentUser: any) {
    // WSP_ADMIN or SUB_ADMIN with INVOICES_CANCEL capability can cancel
    // Capability check is done by the guard, but we also check here for service-level validation
    if (currentUser.role !== 'WSP_ADMIN' && currentUser.role !== 'SUB_ADMIN') {
      throw new ForbiddenException('Only WSP_ADMIN or SUB_ADMIN can cancel invoices');
    }

    const invoice = await this.prisma.invoice.findUnique({
      where: { id },
      include: {
        client: {
          include: {
            pos: {
              select: {
                id: true,
                name: true,
                location: true,
              },
            },
          },
        },
        subscription: true,
        payments: true,
      },
    });

    if (!invoice) {
      throw new NotFoundException(`Invoice with ID ${id} not found`);
    }

    // Update notes to mark as cancelled
    const cancelledNotes = invoice.notes
      ? `[CANCELLED] ${invoice.notes}`
      : '[CANCELLED]';

    const cancelledInvoice = await this.prisma.invoice.update({
      where: { id },
      data: {
        notes: cancelledNotes,
      },
      include: {
        client: {
          include: {
            pos: {
              select: {
                id: true,
                name: true,
                location: true,
              },
            },
          },
        },
        subscription: true,
        payments: {
          orderBy: {
            createdAt: 'desc',
          },
        },
      },
    });

    // Calculate and attach status
    const status = this.calculateInvoiceStatus(cancelledInvoice);

    // Audit log
    await this.auditLogger.log({
      context: {
        userId: currentUser.id,
        userRole: currentUser.role as UserRole,
        ipAddress: null,
        userAgent: null,
      },
      action: AuditAction.UPDATE,
      entityType: EntityType.INVOICE,
      entityId: id,
      oldValues: { notes: invoice.notes },
      newValues: { notes: cancelledNotes },
      description: 'Cancel invoice',
    });

    return { ...cancelledInvoice, status };
  }

  async exportToExcel(query: any, currentUser: any): Promise<ExcelJS.Workbook> {
    const invoices = await this.findAll(query, currentUser);

    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Invoices');

    worksheet.columns = [
      { header: 'Invoice Number', key: 'invoiceNumber', width: 20 },
      { header: 'Client Name', key: 'clientName', width: 25 },
      { header: 'Client Email', key: 'clientEmail', width: 30 },
      { header: 'POS', key: 'posName', width: 20 },
      { header: 'Amount', key: 'amount', width: 15 },
      { header: 'Status', key: 'status', width: 12 },
      { header: 'Issue Date', key: 'issueDate', width: 15 },
      { header: 'Due Date', key: 'dueDate', width: 15 },
      { header: 'Total Paid', key: 'totalPaid', width: 15 },
      { header: 'Payment Method', key: 'paymentMethod', width: 18 },
      { header: 'Payment Date', key: 'paymentDate', width: 15 },
    ];

    worksheet.getRow(1).font = { bold: true };
    worksheet.getRow(1).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFE0E0E0' },
    };

    invoices.forEach((invoice: any) => {
      const totalPaid = invoice.payments.reduce((sum: number, payment: any) => {
        return sum + Number(payment.amountPaid) + Number(payment.extraAmount);
      }, 0);

      const payment = invoice.payments && invoice.payments.length > 0 ? invoice.payments[0] : null;

      worksheet.addRow({
        invoiceNumber: invoice.invoiceNumber,
        clientName: invoice.client.fullName,
        clientEmail: invoice.client.email,
        posName: invoice.client.pos.name,
        amount: Number(invoice.amount).toFixed(2),
        status: invoice.status,
        issueDate: new Date(invoice.issueDate).toLocaleDateString(),
        dueDate: new Date(invoice.dueDate).toLocaleDateString(),
        totalPaid: totalPaid.toFixed(2),
        paymentMethod: payment?.paymentMethod || 'N/A',
        paymentDate: payment?.paymentDate ? new Date(payment.paymentDate).toLocaleDateString() : 'N/A',
      });
    });

    worksheet.getColumn('amount').numFmt = '#,##0.00';
    worksheet.getColumn('totalPaid').numFmt = '#,##0.00';

    return workbook;
  }

  async exportToPDF(query: any, currentUser: any): Promise<InstanceType<typeof PDFDocument>> {
    const invoices = await this.findAll(query, currentUser);

    const doc = new PDFDocument({ margin: 50 });

    doc.fontSize(20).text('Invoices Report', { align: 'center' });
    doc.moveDown();
    doc.fontSize(10).text(`Generated: ${new Date().toLocaleString()}`, { align: 'center' });
    doc.moveDown(2);

    invoices.forEach((invoice: any, index: number) => {
      if (index > 0) {
        doc.addPage();
      }

      doc.fontSize(16).text(`Invoice: ${invoice.invoiceNumber}`, { underline: true });
      doc.moveDown();

      const totalPaid = invoice.payments.reduce((sum: number, payment: any) => {
        return sum + Number(payment.amountPaid) + Number(payment.extraAmount);
      }, 0);

      const payment = invoice.payments && invoice.payments.length > 0 ? invoice.payments[0] : null;

      doc.fontSize(12);
      doc.text(`Client: ${invoice.client.fullName}`);
      doc.text(`Email: ${invoice.client.email}`);
      doc.text(`POS: ${invoice.client.pos.name}`);
      doc.moveDown();

      doc.text(`Amount: ${Number(invoice.amount).toFixed(2)}`);
      doc.text(`Status: ${invoice.status}`);
      doc.text(`Total Paid: ${totalPaid.toFixed(2)}`);
      doc.moveDown();

      doc.text(`Issue Date: ${new Date(invoice.issueDate).toLocaleDateString()}`);
      doc.text(`Due Date: ${new Date(invoice.dueDate).toLocaleDateString()}`);
      doc.moveDown();

      if (payment) {
        doc.text(`Payment Method: ${payment.paymentMethod}`);
        doc.text(`Payment Date: ${new Date(payment.paymentDate).toLocaleDateString()}`);
        if (payment.paymentReference) {
          doc.text(`Payment Reference: ${payment.paymentReference}`);
        }
        doc.moveDown();
      }

      if (invoice.notes) {
        doc.text(`Notes: ${invoice.notes}`);
        doc.moveDown();
      }

      doc.moveTo(50, doc.y).lineTo(550, doc.y).stroke();
      doc.moveDown();
    });

    return doc;
  }
}

