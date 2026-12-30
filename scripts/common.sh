# Shared by setup.sh and deploy.sh: the names of everything in Google Cloud.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
: "${ACCOUNT:?}" "${PROJECT:?}"
REGION=europe-west4 SERVICE=web MIRROR=ghcr BUCKET="$PROJECT-items"
RUNNER="web-runner@$PROJECT.iam.gserviceaccount.com"
BUILDER="builder@$PROJECT.iam.gserviceaccount.com"
g() { gcloud --account="$ACCOUNT" --project="$PROJECT" --quiet "$@"; }
exists() { g "$@" >/dev/null 2>&1; }
