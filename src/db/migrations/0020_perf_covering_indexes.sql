CREATE INDEX `idx_tx_stats_date` ON `transactions` (`date_key`,`type`,`amount_base_cents`,`fee`,`exchange_rate`,`category_id`);--> statement-breakpoint
CREATE INDEX `idx_tx_stats_category` ON `transactions` (`category_id`,`type`,`date_key`,`amount_base_cents`);--> statement-breakpoint
CREATE INDEX `idx_tx_stats_account` ON `transactions` (`account_id`,`date_key`,`type`,`amount`,`fee`,`to_amount`,`amount_base_cents`,`exchange_rate`);--> statement-breakpoint
CREATE INDEX `idx_tx_stats_to_account` ON `transactions` (`to_account_id`,`date_key`,`type`,`to_amount`,`amount`);--> statement-breakpoint
CREATE INDEX `idx_tx_history_out` ON `transactions` (`date_key`,`account_id`,`type`,`amount`,`fee`);--> statement-breakpoint
CREATE INDEX `idx_tx_history_in` ON `transactions` (`date_key`,`to_account_id`,`type`,`to_amount`,`amount`);--> statement-breakpoint
CREATE INDEX `idx_tx_smart_tag` ON `transactions` (`id`) WHERE instr(`tags`, '智能') > 0;
