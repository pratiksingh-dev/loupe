CREATE TYPE "public"."sync_status" AS ENUM('pending', 'syncing', 'ok', 'error');--> statement-breakpoint
ALTER TABLE "flows" DROP CONSTRAINT "flows_start_node_id_design_nodes_id_fk";
--> statement-breakpoint
DROP INDEX "design_nodes_source_ext_ver";--> statement-breakpoint
ALTER TABLE "design_nodes" ADD COLUMN "page_name" text;--> statement-breakpoint
ALTER TABLE "design_nodes" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "design_sources" ADD COLUMN "version" text;--> statement-breakpoint
ALTER TABLE "design_sources" ADD COLUMN "sync_status" "sync_status" DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "design_sources" ADD COLUMN "sync_error" text;--> statement-breakpoint
ALTER TABLE "design_sources" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "integrations" ADD COLUMN "external_account_id" text NOT NULL;--> statement-breakpoint
ALTER TABLE "integrations" ADD COLUMN "display_name" text;--> statement-breakpoint
ALTER TABLE "integrations" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "flows" ADD CONSTRAINT "flows_start_node_id_design_nodes_id_fk" FOREIGN KEY ("start_node_id") REFERENCES "public"."design_nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "design_nodes_source_ext" ON "design_nodes" USING btree ("source_id","external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "design_sources_project_key" ON "design_sources" USING btree ("project_id","external_key");--> statement-breakpoint
CREATE UNIQUE INDEX "integrations_org_adapter_account" ON "integrations" USING btree ("org_id","adapter_id","external_account_id");