#!/bin/bash
# Prepares a Google Cloud project: one private bucket, and identities that can do no more than they need.
# Safe to run again. The project must exist and have billing. Nothing outside that project is touched.
#   ACCOUNT=you@example.com PROJECT=my-project ./scripts/setup.sh
source "$(dirname "$0")/common.sh"

g services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com storage.googleapis.com cloudscheduler.googleapis.com

# Soft delete off: by default a bucket keeps deleted files for 7 more days, and here deleted must mean deleted.
exists storage buckets describe "gs://$BUCKET" || g storage buckets create "gs://$BUCKET" --location="$REGION" \
  --uniform-bucket-level-access --public-access-prevention --soft-delete-duration=0
g storage buckets update "gs://$BUCKET" --clear-soft-delete --no-versioning --lifecycle-file=scripts/lifecycle.json

# Request logs hold IP addresses (never content or links). The site promises one day.
g logging buckets update _Default --location=global --retention-days=1 >/dev/null

# The service gets its own identity that can reach this one bucket and nothing else.
exists iam service-accounts describe "$RUNNER" || { g iam service-accounts create web-runner; sleep 10; }
g storage buckets add-iam-policy-binding "gs://$BUCKET" --member="serviceAccount:$RUNNER" --role=roles/storage.objectUser >/dev/null

# Building gets its own identity too. Google gives the default one editor rights on the whole project, so those go.
exists iam service-accounts describe "$BUILDER" || { g iam service-accounts create builder; sleep 10; }
g projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$BUILDER" --role=roles/run.builder --condition=None >/dev/null
NUMBER=$(g projects describe "$PROJECT" --format='value(projectNumber)')
g projects remove-iam-policy-binding "$PROJECT" --member="serviceAccount:$NUMBER-compute@developer.gserviceaccount.com" --role=roles/editor --all >/dev/null 2>&1 || true

# Cloud Run can't read GitHub's image store directly. This passes the images on unchanged, with the same fingerprint.
exists artifacts repositories describe "$MIRROR" --location="$REGION" || g artifacts repositories create "$MIRROR" --location="$REGION" \
  --repository-format=docker --mode=remote-repository --remote-docker-repo=https://ghcr.io
echo "Ready: $PROJECT"
