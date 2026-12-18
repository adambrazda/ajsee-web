# OPT-01F4D2

Restore accepts only the immediate parent ID and retrieves verified immutable bytes from storage. Preserve current ledger and protected assets; reject incompatible parent rather than overwrite history. Forward activation uses existing CAS and validation. Tests use isolated Map doubles, including simulated parent read failure and concurrent restore/refresh. Full semantic coordinator wiring and actual localized policy gate remain pending; this conservative restore cannot restore a parent with changed protected assets. No production changes.
