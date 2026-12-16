ALTER TABLE "flows" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "flows" ADD COLUMN "deleted_at" timestamp with time zone;