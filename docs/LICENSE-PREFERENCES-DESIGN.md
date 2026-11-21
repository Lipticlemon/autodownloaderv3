# License-associated preferences

The application should restore quality and the five slot names for each valid license across devices. The user chose to keep folder paths local to each computer.

The licensing Worker is the authority for a shared, versioned preference record associated with a license. Requests must validate an active license and its registered device, and must not expose one license's settings to another. Each write must include the revision previously read; on a conflict the app must pull the newer record and avoid silently overwriting it. The initial migration should upload existing preferences only when the license has no cloud record. An empty or unreachable server response must not replace a user's local preferences with defaults.

Quality must also be persisted locally so it survives restarts when cloud operations fail. Failed synchronization should be visible and retryable, with local changes retained. A new installation should pull shared preferences before offering to initialize them. Updates should be tested using synthetic licenses and devices, including revocation, isolation, first-use migration, conflicting writes, offline recovery, and invalid data. Preserve the existing license database and settings.
