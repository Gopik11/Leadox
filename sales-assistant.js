"use strict";

const KINDS = ["elevator_pitch", "introduction_email", "followup_email", "proposal_reminder", "meeting_request", "whatsapp"];

function generateDraft(kind, input) {
  const company = input.company;
  const product = input.product;
  const pain = input.pain_points;
  const industry = input.industry || "your industry";
  const country = input.country || "your market";
  const stage = input.stage;
  const opening = "Hello,\n\nI am reaching out to " + company + " about " + product + ".";
  const signoff = "\n\nBest,\n[Your name]";
  if (kind === "elevator_pitch") return [
    { label: "30-second pitch", text: "Hello, I am [your name]. I would like to explore whether " + product + " could be relevant to " + company + " as you work on " + pain + ". I understand that priorities vary across " + industry + " and " + country + ", so I would start by listening to your team rather than assuming a solution. Could we arrange a short conversation to discuss your goals and decide whether a deeper discussion makes sense?" },
    { label: "60-second pitch", text: "Hello, I am [your name], and I would welcome the opportunity to learn more about " + company + ". I understand that " + pain + " is an area you would like to discuss. I would like to explore whether " + product + " could be relevant to that priority, while recognising that the right approach depends on your team's goals, constraints and current processes. Our conversation could begin with what is working today, where the biggest challenges are, and what a useful outcome would look like. We can then consider the questions that matter in " + industry + " and " + country + ", including any practical requirements your team identifies. At the current " + stage + " stage, my aim is to agree on a useful next step, not to make assumptions about fit. Would a short conversation be worthwhile?" }
  ];
  if (kind === "introduction_email") return [{ label: "Introduction email", text: "Subject: Introduction regarding " + product + "\n\n" + opening + "\n\nI would welcome the chance to learn how your team is approaching " + pain + " and whether a conversation about " + product + " would be useful. Would you be available for a short introduction?" + signoff }];
  if (kind === "followup_email") return [{ label: "Follow-up email", text: "Subject: Following up with " + company + "\n\n" + opening + "\n\nI wanted to follow up on the possibility of discussing " + pain + ". If this is a priority, could we arrange a short conversation about your next steps?" + signoff }];
  if (kind === "proposal_reminder") return [{ label: "Proposal reminder", text: "Subject: Checking in on the proposal\n\nHello,\n\nI am checking in with " + company + " about the proposal for " + product + ". Please let me know whether you have questions or would like to discuss how it relates to " + pain + ". What would be a convenient next step?" + signoff }];
  if (kind === "meeting_request") return [
    { label: "Meeting request", text: "Subject: Meeting to discuss " + pain + "\n\n" + opening + "\n\nCould we schedule a short meeting to discuss your priorities around " + pain + " and whether " + product + " is relevant? Please suggest a convenient time." + signoff },
    { label: "Meeting opener", text: "Thank you for meeting with me. Before discussing " + product + ", could you share how " + company + " is approaching " + pain + " and what you would like to achieve?" }
  ];
  if (kind === "whatsapp") return [{ label: "WhatsApp draft", text: "Hello, I am [your name]. Could we arrange a short conversation about " + company + "'s priorities around " + pain + " and whether " + product + " might be relevant? Thank you." }];
  throw new Error("Unsupported assistant draft type");
}

module.exports = { KINDS, generateDraft };
