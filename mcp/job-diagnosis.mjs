const unknown = "DISPATCH_OUTCOME_UNKNOWN";
const transport = {
  [unknown]: ["Delivery outcome is unknown.", "Check whether the receiver already processed this delivery before retrying or replaying it."],
  DNS_ERROR: ["DNS lookup failed.", "Check the endpoint hostname and DNS records."],
  CONNECTION_ERROR: ["Connection failed.", "Check the endpoint port, firewall and load balancer."],
  TLS_ERROR: ["TLS error.", "Check the endpoint certificate, hostname and certificate chain."],
  TIMEOUT: ["Request timed out.", "Check receiver logs and handler latency at the attempt time."],
  NETWORK_ERROR: ["Network error.", "Check endpoint availability and receiver logs at the attempt time."],
};
const waiting = {
  destination_paused: "Destination is paused.",
  destination_rate_limit: "Waiting for the destination rate limit.",
  destination_parallelism_limit: "Waiting for an available destination slot.",
};
const statuses = {
  pending: "Waiting to be sent.",
  processing: "Sending to the endpoint.",
  retrying: "Retry scheduled.",
  succeeded: "Delivered successfully.",
  failed: "Delivery failed.",
  canceled: "Delivery was canceled.",
  expired: "Delivery deadline passed.",
};
const retryDecisions = ["backoff", "retry_after", "attempt_limit", "non_retryable", "delivery_deadline"];
const isPresent = Object.hasOwn;

function timestamp(value) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value))) {
    const date = new Date(value);
    if (date.getUTCFullYear() > 1) return date.toISOString();
  }
}

export function summarizeJob(id, job, history) {
  if (job?.id !== id || typeof job.status !== "string" || !isPresent(statuses, job.status) ||
      !Number.isSafeInteger(job.attempt_count) || job.attempt_count < 0 ||
      !history || !(Array.isArray(history.attempts) || history.attempts === null)) {
    throw new Error("SendMQ returned an unexpected job or attempt history.");
  }
  const { status, attempt_count } = job;
  const attempt = attempt_count > 0 && history.attempts?.find((item) => item?.attempt_number === attempt_count);
  const http = attempt?.http_status;
  const httpStatus = Number.isInteger(http) && http >= 100 && http <= 599 ? http : undefined;
  const errorCode = isPresent(transport, attempt?.error_code) ? attempt.error_code : undefined;
  const retryDecision = retryDecisions.includes(attempt?.retry_decision) ? attempt.retry_decision : undefined;
  const isWaiting = status === "pending" || status === "retrying";
  const waitingReason = isWaiting && isPresent(waiting, job.waiting_reason) ? job.waiting_reason : undefined;
  const outcomeUnknown = job.last_error === unknown || (!httpStatus && errorCode === unknown);

  let summary = waitingReason ? waiting[waitingReason] : statuses[status];
  let check;
  if (outcomeUnknown) {
    summary += ` ${transport[unknown][0]}`;
    check = transport[unknown][1];
  } else if (!waitingReason && ["succeeded", "failed", "retrying"].includes(status)) {
    const outcome = httpStatus ? `Endpoint returned HTTP ${httpStatus}.` : errorCode && transport[errorCode][0];
    if (outcome) summary = status === "retrying" ? `${outcome} ${summary}` : outcome;
    if (httpStatus === 429) check = "Check the receiver rate limit and its Retry-After response header.";
    else if (httpStatus >= 500) check = "Check endpoint logs and upstream dependencies at the attempt time.";
    else if (!httpStatus && errorCode) check = transport[errorCode][1];
  }
  const nextRetry = status === "retrying" && !waitingReason
    ? timestamp(job.next_attempt_at) ?? timestamp(attempt?.next_retry_at)
    : undefined;
  return {
    job_id: id,
    status,
    attempt_count,
    summary,
    ...(waitingReason && { waiting_reason: waitingReason }),
    ...(nextRetry && { next_retry_at: nextRetry }),
    ...(attempt && { latest_attempt: {
      attempt_number: attempt_count,
      ...(httpStatus && { http_status: httpStatus }),
      ...(errorCode && { error_code: errorCode }),
      ...(retryDecision && { retry_decision: retryDecision }),
    } }),
    ...(check && { check }),
  };
}
