"use strict";

const requestForm = document.getElementById("subscription-form");
const requestStatus = document.getElementById("subscription-status");
const planSelect = requestForm.elements.plan;
const requestButton = requestForm.querySelector('button[type="submit"]');

async function loadPlans() {
  try {
    const response = await fetch("/api/public/plans");
    if (!response.ok) throw new Error("Plans could not be loaded. Please reload this page and try again.");
    const plans = await response.json();
    planSelect.replaceChildren(new Option("Select a plan", ""));
    plans.forEach(function (plan) { planSelect.add(new Option(plan.name, plan.code)); });
    if (!plans.length) throw new Error("No plans are currently available. Please try again later.");
    planSelect.disabled = false;
    requestButton.disabled = false;
  } catch (error) {
    requestStatus.textContent = error.message;
    requestStatus.className = "request-error";
  }
}

requestForm.addEventListener("submit", async function (event) {
  event.preventDefault();
  requestButton.disabled = true;
  requestStatus.textContent = "Sending your request…";
  requestStatus.className = "";
  try {
    const response = await fetch("/api/subscription-requests", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Requested-With": "fetch" },
      body: JSON.stringify({
        company: requestForm.elements.company.value,
        contact_name: requestForm.elements.contact_name.value,
        email: requestForm.elements.email.value,
        plan: planSelect.value
      })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Your request could not be sent.");
    requestForm.reset();
    requestStatus.textContent = "Request received. A LeadOx administrator will review your details.";
    requestStatus.className = "request-success";
  } catch (error) {
    requestStatus.textContent = error.message;
    requestStatus.className = "request-error";
  } finally {
    requestButton.disabled = false;
  }
});

loadPlans();
