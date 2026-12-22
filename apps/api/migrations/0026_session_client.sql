-- Which app and version each session last used ("ios 1.1.0 (45)", "web 1.1.0"), from the
-- X-Qrono-Client header, so support can see what a customer is running (docs/RELEASES.md).
ALTER TABLE sessions ADD COLUMN client TEXT;
