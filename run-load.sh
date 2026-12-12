#!/usr/bin/env bash
# Runs load.js against a worker node.
# Uses WORKER_IP if set; otherwise finds a running worker's public IP via AWS CLI.
set -euo pipefail

AWS_REGION="${AWS_REGION:-ap-southeast-3}"

if [ -z "${WORKER_IP:-}" ]; then
  WORKER_IP="$(aws ec2 describe-instances --region "$AWS_REGION" \
    --filters "Name=tag:Name,Values=workers-node-*" "Name=instance-state-name,Values=running" \
    --query "Reservations[].Instances[].PublicIpAddress | [0]" --output text)"
  if [ -z "$WORKER_IP" ] || [ "$WORKER_IP" = "None" ]; then
    echo "No running worker node found in $AWS_REGION. Set WORKER_IP to override." >&2
    exit 1
  fi
  echo "Using worker node $WORKER_IP (detected)" >&2
fi

exec k6 run -e WORKER_IP="$WORKER_IP" "$(dirname "$0")/load.js" "$@"
