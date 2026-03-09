-- AlterEnum
ALTER TYPE "EntityType" ADD VALUE 'PASSWORD_CHANGE_REQUEST';

-- CreateTable
CREATE TABLE "password_change_requests" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "new_password_hash" TEXT NOT NULL,
    "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "requested_by" UUID,
    "approved_by" UUID,
    "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMP(3),

    CONSTRAINT "password_change_requests_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "password_change_requests" ADD CONSTRAINT "password_change_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_change_requests" ADD CONSTRAINT "password_change_requests_requested_by_fkey" FOREIGN KEY ("requested_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_change_requests" ADD CONSTRAINT "password_change_requests_approved_by_fkey" FOREIGN KEY ("approved_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
