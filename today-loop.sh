#!/usr/bin/env bash
# The robot's round-the-clock loop: one round at every :15 and :45 (Dhaka time), run by today-sales.yml.
#   08:00-23:50  pull today's outlet sales
#   00:00-03:00  start the overnight Report Library pull, once a night
#   07:45-12:00  start the full morning pull if nothing has started it yet; once more if that one failed
# After ~5h40m it hands over to a fresh run of itself (GitHub stops a job at 6 h). Three failed rounds in
# a row end this run red at once, and a fresh run carries on.
set -u
repo="$GITHUB_REPOSITORY"
start() { for _ in 1 2 3; do gh workflow run "$@" -R "$repo" --ref main && return 0; sleep 60; done; echo "::error::Could not start $1."; return 1; }
# Runs of daily-pull.yml matching a query and a jq filter; "?" when GitHub does not answer.
runs() { gh api "repos/$repo/actions/workflows/daily-pull.yml/runs?$1" -q "[.workflow_runs[] | select($2)] | length" || echo '?'; }
end=$(( $(date +%s) + 340 * 60 )); failed=0
while :; do
  hm=$(TZ=Asia/Dhaka date +%H%M)
  if [ "$hm" -ge 0745 ] && [ "$hm" -lt 1200 ]; then
    since=$(date -u -d "$(TZ=Asia/Dhaka date +%F) 07:00 +0600" +%Y-%m-%dT%H:%M:%SZ)
    # Nothing running, waiting or successful since 07:00, and at most one failed try.
    if [ "$(runs "created=>=$since" '.display_title != "Report Library" and (.status != "completed" or .conclusion == "success")')" = 0 ]; then
      case "$(runs "created=>=$since" '.display_title != "Report Library"')" in 0|1) start daily-pull.yml && echo "Started the morning pull.";; esac
    fi
  fi
  if [ "$hm" -lt 0300 ]; then
    since=$(date -u -d '-6 hours' +%Y-%m-%dT%H:%M:%SZ)
    if [ "$(runs "created=>=$since" '.display_title == "Report Library"')" = 0 ]; then start daily-pull.yml -f library=yes && echo "Started the overnight Report Library pull."; fi
  fi
  if [ "$hm" -lt 0800 ] || [ "$hm" -gt 2350 ]; then
    echo "$hm Dhaka: no sales round at night."
  # Don't publish at the same time as the full morning pull. (A Report Library run publishes elsewhere, so it does not count.)
  elif [ "$(runs 'status=in_progress' '.display_title != "Report Library"')" != 0 ]; then
    echo "Full pull is running (or GitHub did not answer): skipping this round."
  elif node daily-pull.mjs; then failed=0
  else failed=$(( failed + 1 )); echo "::warning::This round failed ($failed in a row)."
  fi
  if [ "$failed" -ge 3 ]; then
    start today-sales.yml; echo "::error::Today's sales failed 3 rounds in a row; the reason is in the lines above. A fresh run carries on."; exit 1
  fi
  wait=$(( 1800 - ( $(date +%s) - 900 ) % 1800 ))
  # Hand over before the next round would pass the 6-hour job limit.
  if [ $(( $(date +%s) + wait )) -ge "$end" ]; then
    start today-sales.yml || exit 1
    echo "Handed over to a fresh run."
    [ "$failed" = 0 ] || { echo "::error::The last $failed round(s) of today's sales failed."; exit 1; }
    exit 0
  fi
  echo "Next round in $(( wait / 60 )) min."
  sleep "$wait"
done
