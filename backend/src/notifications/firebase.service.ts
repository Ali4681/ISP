import { Injectable, Logger } from '@nestjs/common';
import * as admin from 'firebase-admin';
import { ConfigService } from '@nestjs/config';
import * as path from 'path';

@Injectable()
export class FirebaseService {
  private readonly logger = new Logger(FirebaseService.name);
  private initialized = false;

  constructor(private configService: ConfigService) {
    this.initializeFirebase();
  }

  private initializeFirebase() {
    const serviceAccountPath = this.configService.get<string>('FIREBASE_SERVICE_ACCOUNT_PATH');
    const serviceAccountJson = this.configService.get<string>('FIREBASE_SERVICE_ACCOUNT_JSON');

    if (!serviceAccountPath && !serviceAccountJson) {
      this.logger.warn('Firebase credentials not configured, Firebase notifications disabled');
      return;
    }

    try {
      // Check if already initialized to handle hot-reload
      if (admin.apps.length > 0) {
        const currentApp = admin.app();
        this.logger.log(`Firebase already initialized (hot-reload). Project ID: ${currentApp.options.projectId}`);
        this.initialized = true;
        return;
      }

      if (serviceAccountJson) {
        const serviceAccount = JSON.parse(serviceAccountJson);
        admin.initializeApp({
          credential: admin.credential.cert(serviceAccount),
        });
      } else if (serviceAccountPath) {
        const absolutePath = path.resolve(process.cwd(), serviceAccountPath);
        const serviceAccount = require(absolutePath);
        admin.initializeApp({
          credential: admin.credential.cert(serviceAccount),
          projectId: serviceAccount.project_id, // Explicitly set project ID
        });
      }

      const defaultApp = admin.app();
      this.initialized = true;
      this.logger.log(`Firebase initialized. Project ID: ${defaultApp.options.projectId}`);
    } catch (error) {
      this.logger.error(`Failed to initialize Firebase: ${error.message}`);
      this.logger.error(error.stack);
    }
  }

  async sendNotification(
    token: string,
    title: string,
    body: string,
    data?: any,
  ): Promise<boolean> {
    if (!this.initialized) {
      this.logger.warn('Firebase not initialized');
      return false;
    }

    try {
      const message: admin.messaging.Message = {
        token,
        notification: {
          title,
          body,
        },
        data: data ? this.stringifyData(data) : undefined,
        webpush: {
          notification: {
            title,
            body,
            icon: '/icon-192x192.png',
            badge: '/badge-72x72.png',
            requireInteraction: false,
          },
          fcmOptions: {
            link: '/',
          },
        },
        android: {
          priority: 'high',
        },
        apns: {
          headers: {
            'apns-priority': '10',
          },
        },
      };

      const response = await admin.messaging().send(message);
      this.logger.log(`Firebase notification sent successfully. Message ID: ${response}`);
      return true;
    } catch (error: any) {
      this.logger.error(`Failed to send Firebase notification. Full Token: "${token}"`);
      this.logger.error(`Error code: ${error.code}`);
      this.logger.error(`Error details: ${JSON.stringify(error)}`);
      
      if (error.code === 'messaging/invalid-registration-token' || 
          error.code === 'messaging/registration-token-not-registered') {
        this.logger.error('Invalid or expired FCM token. User needs to re-register device.');
      }
      
      return false;
    }
  }

  private stringifyData(data: any): { [key: string]: string } {
    const result: { [key: string]: string } = {};
    for (const key in data) {
      if (data.hasOwnProperty(key)) {
        result[key] = typeof data[key] === 'string' ? data[key] : JSON.stringify(data[key]);
      }
    }
    return result;
  }
}
