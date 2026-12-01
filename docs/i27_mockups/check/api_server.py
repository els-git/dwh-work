import os
os.environ.update(DWH_DB_HOST="127.0.0.1", DWH_DB_PORT="55443", DWH_DB_NAME="dwh", DWH_APP_PASSWORD="x",
                  DWH_AI_DB_PASSWORD=os.environ.get("SANDBOX_AI_PASSWORD", ""), DWH_ENV_FILE="/nonexistent")
from fastapi import FastAPI
from dwh_api import saved_reports, report_charts
app = FastAPI(); app.include_router(saved_reports.router); app.include_router(report_charts.router)
