CREATE TABLE `nl_recognition_samples` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`text` text NOT NULL,
	`parse_id` text DEFAULT '' NOT NULL,
	`initial_json` text NOT NULL,
	`result_json` text NOT NULL,
	`initial_count` integer DEFAULT 0 NOT NULL,
	`saved_count` integer DEFAULT 0 NOT NULL,
	`accepted_directly` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_nl_samples_created` ON `nl_recognition_samples` (`created_at`);