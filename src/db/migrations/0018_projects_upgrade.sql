ALTER TABLE `projects` ADD `status` text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE `projects` ADD `start_date_key` text;--> statement-breakpoint
ALTER TABLE `projects` ADD `end_date_key` text;--> statement-breakpoint
ALTER TABLE `projects` ADD `budget_cents` integer;--> statement-breakpoint
CREATE TABLE `project_reports` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`snapshot` text NOT NULL,
	`analysis` text NOT NULL,
	`analysis_version` integer DEFAULT 1 NOT NULL,
	`model` text NOT NULL,
	`cost_micros` integer DEFAULT 0 NOT NULL,
	`generated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_project_reports_project_id` ON `project_reports` (`project_id`);
