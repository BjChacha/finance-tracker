type MigrationBundle = {
  journal: { entries: Array<{ idx: number; tag: string }> };
  migrations: Record<string, string>;
};

const migrationBundle = require('../migrations/migrations').default as MigrationBundle;

describe('migrations', () => {
  it('registers the performance covering indexes migration as the latest one', () => {
    expect(migrationBundle.journal.entries.at(-1)).toMatchObject({
      idx: 20,
      tag: '0020_perf_covering_indexes',
    });
    expect(migrationBundle.migrations.m0020).toEqual(expect.any(String));
    expect(migrationBundle.migrations.m0020.length).toBeGreaterThan(0);
  });

  it('0020 adds covering indexes for stats/ledger/balance aggregations and the smart-tag partial index', () => {
    const sql = migrationBundle.migrations.m0020;
    expect(sql).toContain(
      'CREATE INDEX `idx_tx_stats_date` ON `transactions` (`date_key`,`type`,`amount_base_cents`,`fee`,`exchange_rate`,`category_id`)',
    );
    expect(sql).toContain(
      'CREATE INDEX `idx_tx_stats_category` ON `transactions` (`category_id`,`type`,`date_key`,`amount_base_cents`)',
    );
    expect(sql).toContain(
      'CREATE INDEX `idx_tx_stats_account` ON `transactions` (`account_id`,`date_key`,`type`,`amount`,`fee`,`to_amount`,`amount_base_cents`,`exchange_rate`)',
    );
    expect(sql).toContain(
      'CREATE INDEX `idx_tx_stats_to_account` ON `transactions` (`to_account_id`,`date_key`,`type`,`to_amount`,`amount`)',
    );
    expect(sql).toContain(
      'CREATE INDEX `idx_tx_history_out` ON `transactions` (`date_key`,`account_id`,`type`,`amount`,`fee`)',
    );
    expect(sql).toContain(
      'CREATE INDEX `idx_tx_history_in` ON `transactions` (`date_key`,`to_account_id`,`type`,`to_amount`,`amount`)',
    );
    expect(sql).toContain(
      "CREATE INDEX `idx_tx_smart_tag` ON `transactions` (`id`) WHERE instr(`tags`, '智能') > 0",
    );
  });

  it('0019 adds project lifecycle fields and the derived project reports table', () => {
    const sql = migrationBundle.migrations.m0019;
    expect(sql).toContain("ALTER TABLE `projects` ADD `status` text DEFAULT 'active' NOT NULL");
    expect(sql).toContain('ALTER TABLE `projects` ADD `start_date_key` text');
    expect(sql).toContain('ALTER TABLE `projects` ADD `end_date_key` text');
    expect(sql).toContain('ALTER TABLE `projects` ADD `budget_cents` integer');
    expect(sql).toContain('CREATE TABLE `project_reports`');
    expect(sql).toContain('FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`)');
    expect(sql).toContain('ON DELETE cascade');
    expect(sql).toContain('CREATE UNIQUE INDEX `uq_project_reports_project_id` ON `project_reports` (`project_id`)');
  });

  it('0018 creates capture_inbox and capture_account_mappings with cascade delete', () => {
    const sql = migrationBundle.migrations.m0018;
    expect(sql).toContain('CREATE TABLE `capture_inbox`');
    expect(sql).toContain('CREATE UNIQUE INDEX `uq_capture_inbox_staged`');
    expect(sql).toContain('CREATE TABLE `capture_account_mappings`');
    expect(sql).toContain('ON DELETE cascade');
    expect(sql).toContain('CREATE UNIQUE INDEX `uq_capture_account_mapping`');
  });

  it('0017 creates the nl recognition samples table with its time index', () => {
    expect(migrationBundle.journal.entries[17]).toMatchObject({
      idx: 17,
      tag: '0017_nl_recognition_samples',
    });
    const sql = migrationBundle.migrations.m0017;
    expect(sql).toContain('CREATE TABLE `nl_recognition_samples`');
    expect(sql).toContain('`initial_json` text NOT NULL');
    expect(sql).toContain('`result_json` text NOT NULL');
    expect(sql).toContain('`accepted_directly` integer DEFAULT 0 NOT NULL');
    expect(sql).toContain('CREATE INDEX `idx_nl_samples_created`');
  });

  it('keeps the llm usage source migration registered', () => {
    expect(migrationBundle.migrations.m0016).toEqual(expect.any(String));
    expect(migrationBundle.migrations.m0016.length).toBeGreaterThan(0);
  });

  it('0016 adds the call source to llm usage, defaulting old rows to recognition', () => {
    const sql = migrationBundle.migrations.m0016;
    expect(sql).toContain('ALTER TABLE `llm_usage` ADD `source`');
    expect(sql).toContain("DEFAULT 'nl' NOT NULL");
  });

  it('0015 adds the tags column with an empty-array default', () => {
    const sql = migrationBundle.migrations.m0015;
    expect(sql).toContain('ALTER TABLE `transactions` ADD `tags`');
    expect(sql).toContain("DEFAULT '[]' NOT NULL");
    // 旧备注里的「【智能识别】」文本不在迁移里改写：是否转换由启动时询问用户
    expect(sql).not.toContain('UPDATE `transactions`');
  });

  it('0014 creates insights/rules tables and adds category_source', () => {
    const sql = migrationBundle.migrations.m0014;
    expect(sql).toContain('CREATE TABLE `categorization_rules`');
    expect(sql).toContain('CREATE TABLE `insights`');
    expect(sql).toContain('`category_source`');
  });

  it('0013 drops the valuation table and value column', () => {
    const sql = migrationBundle.migrations.m0013;
    expect(sql).toContain('DROP TABLE `asset_valuations`');
    expect(sql).toContain('ALTER TABLE `personal_assets` DROP COLUMN `current_value_cents`');
  });

  it('0010 creates the personal asset tables with lifecycle columns', () => {
    const sql = migrationBundle.migrations.m0010;
    expect(sql).toContain('CREATE TABLE `personal_assets`');
    expect(sql).toContain('`cost_cents` integer NOT NULL');
    expect(sql).toContain('`current_value_cents` integer NOT NULL');
    expect(sql).toContain('`status` text DEFAULT \'holding\' NOT NULL');
    expect(sql).toContain('CREATE TABLE `asset_valuations`');
    expect(sql).toContain('FOREIGN KEY (`asset_id`) REFERENCES `personal_assets`(`id`)');
  });

  it('0009 adds the report analysis contract version', () => {
    const sql = migrationBundle.migrations.m0009;
    expect(sql).toContain('ALTER TABLE `reports` ADD `analysis_version`');
    expect(sql).toContain('DEFAULT 1 NOT NULL');
  });

  it('0008 creates the reports table keyed by period', () => {
    const sql = migrationBundle.migrations.m0008;
    expect(sql).toContain('CREATE TABLE `reports`');
    expect(sql).toContain('`period_key` text NOT NULL');
    expect(sql).toContain('`snapshot` text NOT NULL');
    expect(sql).toContain('`analysis` text NOT NULL');
    expect(sql).toContain(
      'CREATE UNIQUE INDEX `uq_reports_period_key` ON `reports` (`period`,`period_key`)',
    );
  });

  it('keeps the llm usage table registered', () => {
    expect(migrationBundle.migrations.m0007).toEqual(expect.any(String));
    expect(migrationBundle.migrations.m0007.length).toBeGreaterThan(0);
  });

  it('0007 creates the llm usage table with its time index', () => {
    const sql = migrationBundle.migrations.m0007;
    expect(sql).toContain('CREATE TABLE `llm_usage`');
    expect(sql).toContain('`cost_micros` integer DEFAULT 0 NOT NULL');
    expect(sql).toContain('CREATE INDEX `idx_llm_usage_created`');
  });

  it('keeps the transfer category migration registered', () => {
    expect(migrationBundle.migrations.m0006).toEqual(expect.any(String));
    expect(migrationBundle.migrations.m0006.length).toBeGreaterThan(0);
  });

  it('0006 inserts stable transfer presets and backfills both transfer sources', () => {
    const sql = migrationBundle.migrations.m0006;
    expect(sql).toContain("'preset-transfer-account'");
    expect(sql).toContain("'preset-transfer-bill-repayment'");
    expect(sql).toContain("'preset-transfer-withdrawal'");
    expect(sql).toContain("'preset-transfer-deposit'");
    expect(sql).toContain("'preset-transfer-other'");
    expect(sql).toContain('INSERT OR IGNORE INTO `categories`');
    expect(sql).toContain('UPDATE `transactions`');
    expect(sql).toContain('UPDATE `recurring_rules`');
    expect(sql.match(/SET `category_id` = 'preset-transfer-other'/g)).toHaveLength(2);
  });

  it('keeps the client tag migration registered', () => {
    expect(migrationBundle.migrations.m0005).toEqual(expect.any(String));
    expect(migrationBundle.migrations.m0005.length).toBeGreaterThan(0);
  });

  it('0005 adds the idempotency client_tag column with a unique index only', () => {
    const sql = migrationBundle.migrations.m0005;
    expect(sql).toContain('ADD `client_tag`');
    expect(sql).toContain('CREATE UNIQUE INDEX `uq_tx_client_tag`');
    // It must not re-run statements already shipped in earlier migrations (the generated
    // diff can duplicate them when intermediate snapshots are missing).
    expect(sql).not.toContain('CREATE TABLE');
    expect(sql).not.toContain('DROP INDEX');
    expect(sql).not.toContain('ADD `period`');
    expect(sql).not.toContain('ADD `project_id`');
  });

  it('0004 adds the period column and rebuilds the budgets unique index', () => {
    const sql = migrationBundle.migrations.m0004;
    expect(sql).toContain('ADD `period`');
    expect(sql).toContain('DROP INDEX `uq_budgets_category`');
    expect(sql).toContain('CREATE UNIQUE INDEX `uq_budgets_period_category`');
  });

  it('0003 preserves current account types and maps legacy/unknown safely', () => {
    const sql = migrationBundle.migrations.m0003;
    expect(sql).toContain("WHEN `type` = 'digital_wallet' THEN 'digital_wallet'");
    expect(sql).toContain("WHEN `type` = 'stored_value_card' THEN 'stored_value_card'");
    expect(sql).toContain("WHEN `type` = 'credit' THEN 'credit_card'");
    expect(sql).toContain("ELSE 'other'");
  });
});
