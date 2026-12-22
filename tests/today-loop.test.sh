#!/usr/bin/env bash
# Runs today-loop.sh against a fake clock, fake GitHub and fake pull. Needs bash and jq: bash tests/today-loop.test.sh
set -eu
root=$(cd "$(dirname "$0")/.." && pwd); T=$(mktemp -d); trap 'rm -rf "$T"' EXIT; mkdir "$T/bin"; real=$(command -v date)
cat > "$T/bin/date" <<E2
#!/usr/bin/env bash
now=\$(cat "$T/clock"); d=
args=(); while [ \$# -gt 0 ]; do if [ "\$1" = -d ]; then d=\$2; shift 2; else args+=("\$1"); shift; fi; done
case "\$d" in '') d=@\$now;; '-6 hours') d=@\$(( now - 21600 ));; esac
exec $real -d "\$d" "\${args[@]}"
E2
cat > "$T/bin/sleep" <<E2
#!/usr/bin/env bash
echo \$(( \$(cat "$T/clock") + \$1 )) > "$T/clock"
E2
cat > "$T/bin/node" <<E2
#!/usr/bin/env bash
echo "\$(date +%H%M -d @\$(cat $T/clock))" >> "$T/pulls"; echo \$(( \$(cat "$T/clock") + 25 )) > "$T/clock"
[ ! -e "$T/broken" ]
E2
# "gh workflow run" adds a run that ends 20 minutes later; "gh api … -q" filters the runs with jq.
cat > "$T/bin/gh" <<E2
#!/usr/bin/env bash
now=\$(cat "$T/clock"); iso=\$($real -u -d @\$now +%Y-%m-%dT%H:%M:%SZ)
if [ "\$1" = workflow ]; then echo "\$3 \$(TZ=Asia/Dhaka $real -d @\$now +%H%M) \$*" >> "$T/started"
  [ "\$3" = daily-pull.yml ] || exit 0
  t="Daily pull"; case "\$*" in *library=yes*) t="Report Library";; esac
  jq --arg t "\$t" --arg c "\$iso" --argjson e \$(( now + 1200 )) --arg r "\$(cat $T/result)" '. + [{display_title:\$t,created_at:\$c,end:\$e,result:\$r}]' "$T/runs" > "$T/r2"; mv "$T/r2" "$T/runs"; exit 0; fi
since=\$(sed -n 's/.*created=>=//p' <<<"\$2"); only=\$(sed -n 's/.*status=//p' <<<"\$2")
jq --arg s "\$since" --arg o "\$only" --argjson n "\$now" '{workflow_runs:[.[]|select(.created_at>=\$s)|.+(if .end>\$n then {status:"in_progress"} else {status:"completed",conclusion:.result} end)|select(\$o=="" or .status==\$o)]}' "$T/runs" | jq "\$4"
E2
chmod +x "$T"/bin/*
run() { # Dhaka start time, result of started runs
  $real -d "$1 +0600" +%s > "$T/clock"; echo "$2" > "$T/result"; echo '[]' > "$T/runs"; : > "$T/started"; : > "$T/pulls"; rc=0
  GITHUB_REPOSITORY=o/r PATH="$T/bin:$PATH" TZ=UTC bash "$root/today-loop.sh" > "$T/out" 2>&1 || rc=$?; }
is() { [ "$2" = "$3" ] || { echo "FAIL: $1: expected '$3', got '$2'"; cat "$T/out" "$T/started"; exit 1; }; }
count() { grep -c "$1" "$T/$2" || true; }

run '2026-12-22 04:00' success
is 'morning pull starts at 7:45 on its own, once' "$(grep daily-pull.yml "$T/started" | cut -d' ' -f1,2)" 'daily-pull.yml 0745'
is 'a good run ends green' "$rc" 0
is 'and hands over to a fresh run' "$(count '^today-sales.yml' started)" 1

run '2026-12-22 04:00' failure
is 'a failed morning pull is tried once more, not again' "$(grep daily-pull.yml "$T/started" | cut -d' ' -f2 | xargs)" '0745 0815'

run '2026-12-22 21:00' success
is 'library starts once a night' "$(grep library=yes "$T/started" | cut -d' ' -f2 | xargs)" '0015'
is 'no sales round after 23:50' "$(TZ=UTC tail -1 "$T/pulls")" "$(TZ=UTC $real -d '2026-12-22 23:45 +0600' +%H%M)"

touch "$T/broken"; run '2026-12-22 13:00' success
is 'three failed rounds in a row turn the run red' "$rc/$(wc -l < "$T/pulls")" 1/3
is 'and a fresh run carries on' "$(count '^today-sales.yml' started)" 1
rm "$T/broken"
echo 'PASS: today-loop: morning start, one retry, one library a night, red after 3 failed rounds, hand-over'
