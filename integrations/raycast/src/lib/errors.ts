export class FermentedYogurtError extends Error {}

export const states = {
  missing:
    "Fermented Yogurt is not installed in Applications. You can install it there to use these commands.",
  closed: "Fermented Yogurt is not running. You can open it and try again.",
  reads:
    "Fermented Yogurt has AI access turned off. You can turn on “Let AI apps read your meetings” in Fermented Yogurt Settings › Connections.",
  writes:
    "Fermented Yogurt has changes turned off. You can turn on “Let AI apps make changes” in Fermented Yogurt Settings › Connections.",
  calendar:
    "Fermented Yogurt can’t read your calendar. You can connect it in Fermented Yogurt Settings › Connections.",
  invalid:
    "Fermented Yogurt returned an unreadable response. You can update Fermented Yogurt and try again.",
  timeout:
    "Fermented Yogurt did not respond in time. You can check its recording state before trying again.",
  connection:
    "The connection to Fermented Yogurt closed. You can check its recording state before trying again.",
};

export function refusal(message: string): FermentedYogurtError {
  const lower = message.toLowerCase();
  let text =
    "Fermented Yogurt could not complete this request. You can check the app and try again.";
  if (lower.includes("connecting ai apps turned off")) text = states.reads;
  else if (lower.includes("not change them")) text = states.writes;
  else if (lower.includes("isn't running") || lower.includes("is closed"))
    text = states.closed;
  else if (
    lower.includes("calendar") &&
    (lower.includes("no access") ||
      lower.includes("can't read") ||
      lower.includes("no calendar"))
  )
    text = states.calendar;
  else if (lower.includes("already recording"))
    text = "Fermented Yogurt is already recording a meeting.";
  else if (lower.includes("not recording"))
    text = "Fermented Yogurt is not recording a meeting.";
  else if (lower.includes("already paused"))
    text = "The recording is already paused.";
  else if (lower.includes("not paused")) text = "The recording is not paused.";
  else if (lower.includes("notes model is still downloading"))
    text =
      "Fermented Yogurt can answer questions once its notes model finishes downloading.";
  else if (lower.includes("answers questions once"))
    text = "Fermented Yogurt can answer questions once the recording ends.";
  else if (lower.includes("no meeting with id"))
    text = "This meeting is no longer available.";
  else if (lower.includes("not coming up"))
    text =
      "This event is no longer coming up. You can refresh the meeting list.";
  return new FermentedYogurtError(text);
}

export function errorMessage(error: unknown): string {
  return error instanceof FermentedYogurtError
    ? error.message
    : "Fermented Yogurt could not complete this request. You can try again.";
}
