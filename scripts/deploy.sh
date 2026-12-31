#!/bin/bash
# Puts the current commit online, or updates it. Run scripts/setup.sh once before.
#   ACCOUNT=you@example.com PROJECT=my-project BASE_URL=https://example.com ./scripts/deploy.sh
# It takes the image that GitHub built and signed for this commit, and checks that signature first.
# FROM_SOURCE=1 builds from this folder instead. The site then doesn't claim a version, because nobody could check it.
source "$(dirname "$0")/common.sh"
: "${BASE_URL:?}"
APP_NAME=${APP_NAME:-Share and gone}

npm test >/dev/null || { echo 'The tests fail, so nothing goes online. Run: npm test'; exit 1; }
[ -f public/send.shortcut ] || { echo "First make the iPhone shortcut: npm run shortcut -- $BASE_URL"; exit 1; }

if [ "${FROM_SOURCE:-}" = 1 ]; then
  WHAT=(--source=. --build-service-account="projects/$PROJECT/serviceAccounts/$BUILDER")
else
  REPO=$(gh repo view --json nameWithOwner --jq .nameWithOwner)
  IMAGE="ghcr.io/$REPO:$(git rev-parse HEAD)"
  DIGEST=$(gh attestation verify "oci://$IMAGE" --repo "$REPO" --signer-workflow "$REPO/.github/workflows/release.yml" \
    --source-digest "$(git rev-parse HEAD)" --format json --jq '.[0].verificationResult.statement.subject[0].digest.sha256')
  WHAT=(--image="$REGION-docker.pkg.dev/$PROJECT/$MIRROR/$REPO@sha256:$DIGEST")
fi

g run deploy "$SERVICE" "${WHAT[@]}" --region="$REGION" --service-account="$RUNNER" --allow-unauthenticated \
  --memory=4Gi --concurrency=80 --max-instances=2 --timeout=900 --use-http2 \
  --set-env-vars="^|^BUCKET=$BUCKET|BASE_URL=$BASE_URL|APP_NAME=$APP_NAME|HTTP2=1"

# Deletes what is over, every minute.
JOB=(sweep --location="$REGION" --schedule='* * * * *' --uri="$BASE_URL/api/sweep" --http-method=POST)
if exists scheduler jobs describe sweep --location="$REGION"; then g scheduler jobs update http "${JOB[@]}" >/dev/null
else g scheduler jobs create http "${JOB[@]}" >/dev/null; fi
echo "Online: $BASE_URL"
