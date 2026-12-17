"use strict";
/** Shared domain constants. */
const STATUSES = ["Saved", "Applied", "Screening", "Interview", "Offer", "Rejected", "Withdrawn"];
/** Ordered conversion funnel (terminal states are excluded). */
const FUNNEL_STAGES = ["Applied", "Screening", "Interview", "Offer"];
const WORK_MODES = ["Remote", "Hybrid", "Onsite"];
const TERMINAL_STATUSES = ["Rejected", "Withdrawn"];
module.exports = { STATUSES, FUNNEL_STAGES, WORK_MODES, TERMINAL_STATUSES };
