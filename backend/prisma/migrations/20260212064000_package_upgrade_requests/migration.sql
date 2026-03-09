-- CreateTable
CREATE TABLE "package_upgrade_requests" (
    "id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "current_plan_id" UUID NOT NULL,
    "requested_plan_id" UUID NOT NULL,
    "effective_date" TIMESTAMP(3),
    "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "requested_by" UUID NOT NULL,
    "approved_by" UUID,
    "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMP(3),
    "resulting_subscription_id" UUID,

    CONSTRAINT "package_upgrade_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "package_upgrade_requests_subscription_id_idx" ON "package_upgrade_requests"("subscription_id");

-- CreateIndex
CREATE INDEX "package_upgrade_requests_client_id_idx" ON "package_upgrade_requests"("client_id");

-- CreateIndex
CREATE INDEX "package_upgrade_requests_status_idx" ON "package_upgrade_requests"("status");

-- AddForeignKey
ALTER TABLE "package_upgrade_requests" ADD CONSTRAINT "package_upgrade_requests_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "package_upgrade_requests" ADD CONSTRAINT "package_upgrade_requests_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "package_upgrade_requests" ADD CONSTRAINT "package_upgrade_requests_current_plan_id_fkey" FOREIGN KEY ("current_plan_id") REFERENCES "service_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "package_upgrade_requests" ADD CONSTRAINT "package_upgrade_requests_requested_plan_id_fkey" FOREIGN KEY ("requested_plan_id") REFERENCES "service_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "package_upgrade_requests" ADD CONSTRAINT "package_upgrade_requests_requested_by_fkey" FOREIGN KEY ("requested_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "package_upgrade_requests" ADD CONSTRAINT "package_upgrade_requests_approved_by_fkey" FOREIGN KEY ("approved_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
