# Backup and recovery

The Windows launcher keeps its dedicated local PostgreSQL cluster in `.runtime/postgres`; uploaded photographs and proof files live in `storage/private`. Neither directory belongs in source control.

For a recovery rehearsal, configure a **dedicated test database** ending in `_test`, run migrations and integration tests, then run:

```powershell
pnpm db:verify-recovery
```

The command dumps the test database, restores it to a newly generated isolated database on the same local server, compares core record counts and monetary balances, copies and verifies every database-linked private file, and saves a verification receipt under `.runtime/recovery`. It drops only the temporary database it just created. It never restores over the working boutique database. The PostgreSQL user needs permission to create this temporary test database; `PG_BIN` can point to the PostgreSQL bin directory.

For real boutique backups, retain a database dump and matching protected-file copy together, protect access to both, and rehearse restoration before relying on the backup. Pause business writes during a simple paired backup so database references and file contents are consistent. A failed or partial backup is not a recovery point. Retention, off-device storage and scheduling must be configured for the boutique's operating environment.

Do not delete `.runtime/postgres` as if it were a disposable build cache: it contains the launcher's database.
