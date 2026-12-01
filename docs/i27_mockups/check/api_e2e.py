import os, sys, json
os.environ.update(DWH_DB_HOST="127.0.0.1", DWH_DB_PORT="55443", DWH_DB_NAME="dwh", DWH_APP_PASSWORD="x",
                  DWH_AI_DB_PASSWORD=os.environ.get("SANDBOX_AI_PASSWORD", ""), DWH_ENV_FILE="/nonexistent")
from fastapi import FastAPI
from fastapi.testclient import TestClient
from dwh_api import saved_reports, report_charts
app = FastAPI(); app.include_router(saved_reports.router); app.include_router(report_charts.router)
c = TestClient(app); c.cookies.set("dwh_session", "sandbox-token-043")
RID = int(sys.argv[1]); ok = 0; fail = 0
def check(label, cond, extra=""):
    global ok, fail
    print(("PASS " if cond else "FAIL ") + label + (f"  {extra}" if extra and not cond else "")); ok += cond; fail += (not cond)
r = c.get(f"/api/reports/saved/reports/{RID}/charts").json()
check("A01 get: no charts, can edit", r["layout"] is None and r["can_edit"], r)
r = c.get(f"/api/reports/saved/reports/{RID}/chart-fields").json()
kinds = {f["name"]: f["kind"] for f in r.get("fields", [])}
check("A02 fields with kinds", kinds == {"month": "date", "channel": "text", "branch": "text", "credit_amount": "number"}, r)
p1 = {"type": "BAR", "title": "Выдача по месяцам и каналам", "x": "month", "date_step": "MONTH", "series": "channel",
      "stacked": True, "agg": "SUM", "measure": "credit_amount"}
p2 = {"type": "PIE", "title": "Доли филиалов", "x": "branch", "agg": "SUM", "measure": "credit_amount", "link": True}
r = c.post(f"/api/reports/saved/reports/{RID}/chart-preview", json={"panel": p1}).json()
check("A03 preview: 12 months, 3 channels", r["status"] == "OK" and len(r["data"]["categories"]) == 12 and len(r["data"]["series"]) == 3, r)
r = c.post(f"/api/reports/saved/reports/{RID}/charts", json={"layout": "STACK", "panels": [p1, p2]})
check("A04 save", r.status_code == 200 and r.json()["layout"] == "STACK", r.text)
d1 = c.post(f"/api/reports/saved/reports/{RID}/charts/1/data", json={}).json()
total = sum(v or 0 for s in d1["data"]["series"] for v in s["values"])
check("A05 panel 1 counts all rows (not only 1000)", d1["status"] == "OK" and round(total, 2) == float(sum(1000 + (g * 37) % 5000 for g in range(1, 3001))), total)
d2 = c.post(f"/api/reports/saved/reports/{RID}/charts/2/data", json={}).json()
cats = d2["data"]["categories"]
check("A06 panel 2 without click: 20 categories with other", len(cats) == 20 and cats[-1] == report_charts.OTHER, cats)
i, si = next((i, si) for si, sr in enumerate(d1["data"]["series"]) for i, v in enumerate(sr["values"]) if v)
month = d1["data"]["categories"][i]; ser = d1["data"]["series"][si]["name"]
d2f = c.post(f"/api/reports/saved/reports/{RID}/charts/2/data", json={"filter": {"x": month, "series": ser, "has_series": True}}).json()
cell = d1["data"]["series"][si]["values"][i]
tot2 = sum(v or 0 for v in d2f["data"]["series"][0]["values"])
check("A07 linked panel 2 = clicked bar", d2f["status"] == "OK" and round(tot2, 2) == round(cell, 2), (tot2, cell))
r = c.post(f"/api/reports/saved/reports/{RID}/chart-preview", json={"panel": {"type": "BAR", "x": "nope", "agg": "COUNT"}}).json()
check("A08 unknown field refused", r["status"] == "REFUSED" and r["code"] == "CHART_FIELD_MISSING", r)
r = c.post(f"/api/reports/saved/reports/{RID}/chart-preview", json={"panel": {"type": "BAR", "x": "month", "agg": "SUM", "measure": "branch"}}).json()
check("A09 SUM of text refused", r["code"] == "CHART_MEASURE_TYPE", r)
r = c.post(f"/api/reports/saved/reports/{RID}/charts", json={"layout": "STACK", "panels": [{"type": "BAR", "x": "a", "agg": "COUNT", "sql": "1"}]})
check("A10 extra key refused by API", r.status_code == 422, r.status_code)
r = c.post(f"/api/reports/saved/reports/{RID}/chart-preview", json={"panel": {"type": "KPI", "title": "Всего", "agg": "SUM", "measure": "credit_amount"}}).json()
check("A11 indicator", r["status"] == "OK" and round(r["data"]["value"], 2) == round(total, 2), r)
r = c.post(f"/api/reports/saved/reports/{RID}/chart-preview", json={"panel": {"type": "LINE", "x": 'month"; drop table x; --', "agg": "COUNT"}}).json()
check("A12 injection in field name is just a missing field", r["code"] == "CHART_FIELD_MISSING", r)
r = c.post(f"/api/reports/saved/reports/{RID}/charts/2/data", json={"filter": {"x": "x' OR '1'='1"}}).json()
check("A13 injection in filter value is a literal (no rows)", r["status"] == "OK" and r["data"]["categories"] == [], r)
r = c.get(f"/api/reports/saved/reports/{RID}/charts", cookies={"dwh_session": "bad"})
check("A14 no session", r.status_code in (401, 403), r.status_code)
r = c.post(f"/api/reports/saved/reports/{RID}/charts/3/data", json={})
check("A15 panel 3 not found", r.status_code == 404, r.status_code)
r = c.post(f"/api/reports/saved/reports/{RID}/charts/delete").json()
check("A16 delete", r == {"deleted": True}, r)
print(f"RESULT {ok}/{ok+fail}")
