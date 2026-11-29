-- Run once on the existing carrot-db.
ALTER TABLE products ADD COLUMN file_key TEXT;
ALTER TABLE products ADD COLUMN file_name TEXT;
ALTER TABLE orders ADD COLUMN file_key TEXT;
ALTER TABLE orders ADD COLUMN file_name TEXT;
