CREATE TABLE "flow_metrics" (
	"import_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"flow_id" uuid NOT NULL,
	"name" text NOT NULL,
	"unit" text NOT NULL,
	"node_id" uuid,
	"position" integer DEFAULT 0 NOT NULL,
	"day" date NOT NULL,
	"value" double precision NOT NULL,
	CONSTRAINT "flow_metrics_import_id_name_day_pk" PRIMARY KEY("import_id","name","day")
);
--> statement-breakpoint
ALTER TABLE "flow_metrics" ADD CONSTRAINT "flow_metrics_import_id_metric_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."metric_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flow_metrics" ADD CONSTRAINT "flow_metrics_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flow_metrics" ADD CONSTRAINT "flow_metrics_flow_id_flows_id_fk" FOREIGN KEY ("flow_id") REFERENCES "public"."flows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "flow_metrics_flow" ON "flow_metrics" USING btree ("flow_id");