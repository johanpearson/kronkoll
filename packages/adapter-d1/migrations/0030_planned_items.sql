CREATE TABLE `planned_items` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`date` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`category_id` text,
	`text` text DEFAULT '' NOT NULL,
	`declined` text DEFAULT '[]' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "planned_items_date" CHECK(date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
	CONSTRAINT "planned_items_amount" CHECK(amount_minor <> 0),
	CONSTRAINT "planned_items_text" CHECK(length(text) <= 80)
);
--> statement-breakpoint
CREATE INDEX `planned_items_account_date` ON `planned_items` (`account_id`,`date`);