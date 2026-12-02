// I27/I28: where chart settings live and how panels are computed -- a saved report or an opened mart view.
import {
  deleteReportCharts, getChartData, getChartFields, getReportCharts, previewChart, saveReportCharts,
} from './aiApi'
import {
  deleteMartCharts, getMartChartData, getMartChartFields, getMartCharts, previewMartChart, saveMartCharts,
} from './martViewApi'
import type { ChartEditApi } from './ReportChartDialog'

export function reportChartApi(reportId: number): ChartEditApi {
  return {
    getSettings: () => getReportCharts(reportId),
    getFields: () => getChartFields(reportId),
    preview: panel => previewChart(reportId, panel),
    save: (layout, panels) => saveReportCharts(reportId, layout, panels),
    remove: () => deleteReportCharts(reportId),
  }
}

// Mart charts are computed inside the opened view (its filters); the settings belong to the mart.
export function martChartApi(martId: number, viewId: number): ChartEditApi {
  return {
    getSettings: () => getMartCharts(martId),
    getFields: () => getMartChartFields(viewId),
    preview: panel => previewMartChart(viewId, panel),
    save: (layout, panels) => saveMartCharts(martId, layout, panels),
    remove: () => deleteMartCharts(martId),
  }
}

export const reportChartLoader = (reportId: number) =>
  (panelNo: number, filter: Parameters<typeof getChartData>[2]) => getChartData(reportId, panelNo, filter)

export const martChartLoader = (viewId: number) =>
  (panelNo: number, filter: Parameters<typeof getMartChartData>[2]) => getMartChartData(viewId, panelNo, filter)
