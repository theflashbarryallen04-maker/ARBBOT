declare module 'lightweight-charts' {
  export type UTCTimestamp = number & { __brand: 'UTCTimestamp' }
  export type IChartApi = any
  export type ISeriesApi<T = any> = any
  export type SeriesMarker<T = any> = any
  export const ColorType: any
  export const LineStyle: any
  export function createChart(container: HTMLElement, options?: any): IChartApi
}
