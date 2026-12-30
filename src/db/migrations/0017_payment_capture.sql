CREATE TABLE `capture_inbox` (
	`id` text PRIMARY KEY NOT NULL,
	`staged_id` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`source_package` text NOT NULL,
	`channel_group` text NOT NULL,
	`channel_label` text NOT NULL,
	`source_channels_json` text DEFAULT '[]' NOT NULL,
	`occurred_at` integer NOT NULL,
	`amount_cents` integer NOT NULL,
	`currency` text DEFAULT 'CNY' NOT NULL,
	`direction` text DEFAULT 'expense' NOT NULL,
	`merchant` text,
	`institution` text,
	`card_last4` text,
	`wallet_hint` text,
	`confidence` text DEFAULT 'medium' NOT NULL,
	`raw_preview` text DEFAULT '' NOT NULL,
	`matched_account_id` text,
	`matched_category_id` text,
	`linked_transaction_id` text,
	`ai_suggested` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_capture_inbox_staged` ON `capture_inbox` (`staged_id`);--> statement-breakpoint
CREATE INDEX `idx_capture_inbox_status` ON `capture_inbox` (`status`,`occurred_at`);--> statement-breakpoint
CREATE TABLE `capture_account_mappings` (
	`id` text PRIMARY KEY NOT NULL,
	`match_kind` text NOT NULL,
	`institution` text DEFAULT '' NOT NULL,
	`match_key` text NOT NULL,
	`account_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_capture_account_mapping` ON `capture_account_mappings` (`match_kind`,`institution`,`match_key`);
