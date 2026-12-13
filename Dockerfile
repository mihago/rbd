FROM postgres:17-alpine

WORKDIR /lab
COPY t-2_logistics.sql t-2_logistics_id_ranges.sql /lab/source/
COPY docker/ /lab/
RUN sed -i 's/\r$//' /lab/*.sh
COPY --chmod=755 docker/init-node.sh /docker-entrypoint-initdb.d/10-logistics.sh
RUN sed -i 's/\r$//' /docker-entrypoint-initdb.d/10-logistics.sh
