set -e
D=/var/lib/postgresql/e0043; B=/usr/lib/postgresql/16/bin; R=/home/user/dwh-work/database
su postgres -c "$B/pg_ctl -D $D/data stop -m fast" >/dev/null 2>&1 || true
rm -rf $D; mkdir -p $D; chown postgres $D
for f in tests/fixtures/e0_016_ai_stub.sql migrations/016_ai_assistant.sql migrations/017_ai_saved_reports.sql tests/fixtures/e0_018_dm_builder_stub.sql migrations/043_report_charts.sql migrations/043_report_charts.down.sql checks/043_report_charts_check.sql checks/017_ai_saved_reports_check.sql tests/043_report_charts_test.sql tests/017_ai_saved_reports_test.sql; do cp $R/$f $D/; done
chmod 644 $D/*.sql
su postgres -c "$B/initdb -D $D/data -A trust >/dev/null && setsid $B/pg_ctl -D $D/data -o '-p 55443 -k $D' -l $D/log start >/dev/null"; sleep 2
P="psql -X -q -h $D -p 55443 -v ON_ERROR_STOP=1"
su postgres -c "$P -d postgres -c 'CREATE ROLE dwh_admin' -c 'CREATE ROLE dwh_app LOGIN' -c 'CREATE ROLE dwh_etl LOGIN' -c 'CREATE ROLE dwh_report' -c 'CREATE ROLE dwh_ai_ro LOGIN' -c 'CREATE DATABASE dwh OWNER dwh_admin'"
for f in e0_016_ai_stub.sql 016_ai_assistant.sql 017_ai_saved_reports.sql e0_018_dm_builder_stub.sql; do
  echo "== $f"; su postgres -c "$P -d dwh -1 -f $D/$f" 2>&1 | grep -E "ERROR|_DONE" || true; done
CK="PGOPTIONS='-c default_transaction_read_only=on' $P -U dwh_app -d dwh"
echo "== check 017 before"; su postgres -c "$CK -f $D/017_ai_saved_reports_check.sql" | grep -c PASS
echo "== migrate 043"; su postgres -c "$P -d dwh -1 -f $D/043_report_charts.sql" 2>&1 | grep -vE "^$"
echo "== check 043"; su postgres -c "$CK -f $D/043_report_charts_check.sql" | grep -E "PASS|FAIL|^ on"
echo "== check 017 after"; su postgres -c "$CK -f $D/017_ai_saved_reports_check.sql" | grep -c PASS
echo "== test 043"; su postgres -c "$P -d dwh -f $D/043_report_charts_test.sql" 2>&1 | grep -E "PASS|FAIL|ERROR|ALL_" | sed 's/^psql:[^ ]* NOTICE:  //'
echo "== test 017 after 043"; su postgres -c "$P -d dwh -f $D/017_ai_saved_reports_test.sql" 2>&1 | grep -E "FAIL|ERROR|ALL_" | tail -2
echo "== down"; su postgres -c "$P -d dwh -f $D/043_report_charts.down.sql" 2>&1 | grep -E "DONE|ERROR"
echo "== check 017 after down"; su postgres -c "$CK -f $D/017_ai_saved_reports_check.sql" | grep -c PASS
echo "== reapply"; su postgres -c "$P -d dwh -1 -f $D/043_report_charts.sql" 2>&1 | grep -E "DONE|ERROR"
echo "== refuse down with data"; su postgres -c "$P -d dwh" <<'SQL' 2>&1 | grep -E "REFUSED|DONE" || true
INSERT INTO app.ai_request_log (user_id, username, request_kind, question, status, sql_text, object_ids, row_count, finished_at) VALUES (1,'u','REPORT','q','OK','SELECT 1',ARRAY[1],1,now());
INSERT INTO app.report_folder (folder_name, visibility, owner_user_id, owner_username, updated_by_user_id) VALUES ('f','SHARED',1,'u',1);
INSERT INTO app.saved_report (folder_id,title,question,sql_text,object_ids,source_request_id,owner_user_id,owner_username,updated_by_user_id) SELECT max(folder_id),'t','q','SELECT 1',ARRAY[1],(SELECT max(request_id) FROM app.ai_request_log),1,'u',1 FROM app.report_folder;
INSERT INTO app.report_chart (report_id, layout, panels, created_by_user_id, updated_by_user_id) SELECT max(report_id),'STACK','[{"type":"KPI","agg":"COUNT"}]',1,1 FROM app.saved_report;
SQL
su postgres -c "$P -d dwh -f $D/043_report_charts.down.sql" 2>&1 | grep -E "REFUSED|DONE"
echo "== reapply refused"; su postgres -c "$P -d dwh -1 -f $D/043_report_charts.sql" 2>&1 | grep -E "STOP" || echo NOT_REFUSED
su postgres -c "$B/pg_ctl -D $D/data stop -m fast" >/dev/null
