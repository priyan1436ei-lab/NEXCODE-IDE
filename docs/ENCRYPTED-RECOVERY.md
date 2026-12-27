# Encrypted editor recovery

Open a single local folder, set workspace read access to Allow, and open a text file. Use Ctrl+Shift+P and choose **NEXCODE: Encrypted Draft Recovery**.

* **Save snapshot** creates a manual copy. **Enable auto** starts a separate rolling copy. Enter at least 12 characters. Keep the passphrase in a password manager. There is no password reset.
* Automatic capture starts with the visible session's open file editors and schedules another snapshot about 1.5 seconds after edits, tab opens or closes. An abrupt shutdown may lose the latest edits. The previous snapshot remains when no eligible files are open.
* **Stop auto** stops future captures. An already dispatched write can finish. Changing projects, workspace trust or permissions also stops capture. Enable it again after restarting.
* Open the same folder and choose **Recover auto** with the passphrase. **Recover** selects the manual copy. Inspect names and contents before restoring. **Restore as new tabs** creates editable untitled copies. Use Save As to choose each destination. It never writes to the original files automatically.
* Use **Delete auto** after stopping, or **Delete** for the manual snapshot. Both require confirmation.

Each slot holds up to 32 files and 1 MiB of serialized JSON in Theia user storage. Both slots use AES-GCM and separate authenticated contexts. Common secret filenames and hidden paths are skipped. This is a filename filter and cannot detect secrets in source text. Other IDE features such as checkpoints have separate storage policies.

Use one window per folder. Multiple windows can replace the same slot. Recovery covers file-backed text buffers only. Untitled buffers, cursor positions, layout, terminals, running agents and database connections are outside this feature.
