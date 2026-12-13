# Layanan backup: pg_dump (versi sama dengan database) + restic (enkripsi & versi backup).
FROM restic/restic:0.20.0 AS restic

FROM postgres:16-alpine
COPY --from=restic /usr/bin/restic /usr/local/bin/restic
COPY *.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/*.sh
ENTRYPOINT []
CMD ["scheduler.sh"]
