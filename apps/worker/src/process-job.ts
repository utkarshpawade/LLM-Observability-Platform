// The job processor, extracted from index.ts so the integration test can
// exercise it directly without standing up a full BullMQ Worker.

import { ingestJobSchema, type IngestJob } from "@lensight/shared";
import { writeSpanEvents, writeSpans } from "./clickhouse-writer.js";
import { inboundSpanToEventRows, inboundSpanToRow } from "./transform.js";

export interface JobResult {
  spans: number;
  events: number;
}

export async function processIngestJob(rawData: unknown): Promise<JobResult> {
  // Defensive re-validation: the API already validated, but the queue payload
  // is a system boundary and a job could have been crafted/replayed.
  const data: IngestJob = ingestJobSchema.parse(rawData);

  const spanRows = data.spans.map((s) => inboundSpanToRow(s, data.projectId));
  const eventRows = data.spans.flatMap((s) => inboundSpanToEventRows(s, data.projectId));

  // spans first — span_events reference a span_id, and if the events write
  // fails we'd rather have the span than an orphan event.
  await writeSpans(spanRows);
  await writeSpanEvents(eventRows);

  return { spans: spanRows.length, events: eventRows.length };
}
