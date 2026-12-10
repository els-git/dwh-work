# Снимки экранов для документов

Интерфейс выпуска (`frontend/dist`, собрать `npm run build`) открывается в Chromium (Playwright), а все запросы `/api/*` отвечают демонстрационными данными из `fx.cjs`, `fx2.cjs`, `fx3.cjs`, `fx4.cjs` (лицензия, графики отчёта), `fx5.cjs` (графики витрины) — вымышленные имена и цифры, без реальных данных и паролей.

```bash
cd docs/overview/build/screens
for s in s_admin1 s_admin2 s_admin3 s_admin4 s_admin5 s_admin6 s_admin7 s_admin8; do node shoot.cjs ./$s.cjs /tmp/shots; done
python3 build_images.py /tmp/shots ../../img/admin
```

`build_images.py` убирает у снимков во всю высоту боковое меню и режет их на части по пустым промежуткам между блоками.
