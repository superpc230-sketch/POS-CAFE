# Layanan backup: pg_dump (versi sama dengan database) + restic (enkripsi & versi backup)
# + rclone (agar backup juga bisa disimpan di Google Drive, lihat runbook bagian 7.1).
FROM restic/restic:0.20.0 AS restic
FROM rclone/rclone:1.72.0 AS rclone

FROM postgres:16-alpine
COPY --from=restic /usr/bin/restic /usr/local/bin/restic
COPY --from=rclone /usr/local/bin/rclone /usr/local/bin/rclone
COPY *.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/*.sh
ENTRYPOINT []
CMD ["scheduler.sh"]
