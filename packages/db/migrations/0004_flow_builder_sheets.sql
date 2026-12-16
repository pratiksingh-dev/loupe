CREATE TYPE "public"."experiment_status" AS ENUM('running', 'ended');--> statement-breakpoint
ALTER TYPE "public"."import_source" ADD VALUE 'sheets';--> statement-breakpoint
CREATE TABLE "experiments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"flow_id" uuid NOT NULL,
	"node_id" uuid NOT NULL,
	"name" text NOT NULL,
	"hypothesis" text,
	"status" "experiment_status" DEFAULT 'running' NOT NULL,
	"started_at" date NOT NULL,
	"ended_at" date,
	"variants" jsonb NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "design_nodes" ADD COLUMN "linked_node_id" uuid;--> statement-breakpoint
ALTER TABLE "flows" ADD COLUMN "area" text;--> statement-breakpoint
ALTER TABLE "metric_imports" ADD COLUMN "auto_sync" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "metric_imports" ADD COLUMN "last_sync_error" text;--> statement-breakpoint
ALTER TABLE "experiments" ADD CONSTRAINT "experiments_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experiments" ADD CONSTRAINT "experiments_flow_id_flows_id_fk" FOREIGN KEY ("flow_id") REFERENCES "public"."flows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experiments" ADD CONSTRAINT "experiments_node_id_design_nodes_id_fk" FOREIGN KEY ("node_id") REFERENCES "public"."design_nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experiments" ADD CONSTRAINT "experiments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "experiments_flow" ON "experiments" USING btree ("flow_id");--> statement-breakpoint
ALTER TABLE "design_nodes" ADD CONSTRAINT "design_nodes_linked_node_id_design_nodes_id_fk" FOREIGN KEY ("linked_node_id") REFERENCES "public"."design_nodes"("id") ON DELETE set null ON UPDATE no action;