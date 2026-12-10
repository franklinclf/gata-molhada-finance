#!/usr/bin/env bash
# Copies the production database to this machine as a consistent snapshot (SQLite VACUUM INTO, safe while the app runs).
# Opens SSH only for your current IP while it runs and closes it again, even if the copy fails.
# Usage: infra/azure/pull-db.sh [output-file]   (default: /tmp/gmf-prod.sqlite; never overwrites an existing file)
# The file holds real data: keep it out of the repository and delete it when you are done.
set -euo pipefail
# shellcheck source=env.sh
source "$(dirname "$0")/env.sh"

out="${1:-/tmp/gmf-prod.sqlite}"
[[ -e "$out" ]] && { echo "$out already exists. Choose another name or delete it first." >&2; exit 1; }
key="${GMF_SSH_PUBKEY%.pub}"
[[ -f "$key" ]] || { echo "SSH key not found: $key" >&2; exit 1; }

echo "Checking the Azure login..."
az account show --query name -o tsv >/dev/null || { echo "Not logged in to Azure. Run: az login" >&2; exit 1; }
echo "Looking up the VM address..."
host="$(az network public-ip show -g "$GMF_RG" -n "$GMF_PIP_NAME" --query ipAddress -o tsv)"
echo "Looking up your IP..."
mine="$(curl -fsS --max-time 10 https://api.ipify.org || curl -fsS --max-time 10 https://ifconfig.me)"
rule="allow-ssh-pull"

cleanup() { az network nsg rule delete -g "$GMF_RG" --nsg-name "$GMF_NSG_NAME" -n "$rule" --output none 2>/dev/null || true; }
trap cleanup EXIT

echo "Opening SSH for $mine..."
az network nsg rule create -g "$GMF_RG" --nsg-name "$GMF_NSG_NAME" -n "$rule" --priority 120 --direction Inbound --access Allow \
  --protocol Tcp --source-address-prefixes "$mine/32" --destination-port-ranges 22 --output none

# The rule can take a little while to apply; the retries below wait for it.
ssh_opts=(-i "$key" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=15 -o BatchMode=yes)
remote="$GMF_ADMIN_USER@$host"
echo "Waiting for SSH to open (up to 2 minutes)..."
for _ in $(seq 1 12); do
  ssh "${ssh_opts[@]}" "$remote" true 2>/dev/null && break
  sleep 10
done
ssh "${ssh_opts[@]}" "$remote" true || { echo "Could not reach $remote over SSH. Check the key (GMF_SSH_PUBKEY) and the network rule." >&2; exit 1; }
echo "Taking the snapshot on the VM..."
# shellcheck disable=SC2029
ssh "${ssh_opts[@]}" "$remote" "sudo docker exec gmf-app node --disable-warning=ExperimentalWarning -e \"const {DatabaseSync}=require('node:sqlite');new DatabaseSync(process.env.DB_PATH||'data/gmf.sqlite').exec(\\\"VACUUM INTO '/tmp/gmf-pull.sqlite'\\\")\" && sudo docker cp gmf-app:/tmp/gmf-pull.sqlite /tmp/gmf-pull.sqlite && sudo chown $GMF_ADMIN_USER /tmp/gmf-pull.sqlite"
echo "Copying..."
scp "${ssh_opts[@]}" "$remote:/tmp/gmf-pull.sqlite" "$out"
ssh "${ssh_opts[@]}" "$remote" "rm -f /tmp/gmf-pull.sqlite; sudo docker exec gmf-app rm -f /tmp/gmf-pull.sqlite" || true
chmod 600 "$out"
echo "Done: $out"
