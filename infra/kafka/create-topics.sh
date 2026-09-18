#!/bin/sh
set -eu

KAFKA_TOPICS=/opt/kafka/bin/kafka-topics.sh
BOOTSTRAP_SERVER=kafka:29092

create_topic() {
  topic="$1"
  partitions="$2"
  "$KAFKA_TOPICS" --bootstrap-server "$BOOTSTRAP_SERVER" --create --if-not-exists \
    --topic "$topic" --partitions "$partitions" --replication-factor 1
}

create_topic lead.received.v1 6
create_topic lead.normalized.v1 6
create_topic lead.assigned.v1 6
create_topic lead.scored.v1 6
create_topic lead.dlq.v1 3
