/** @jest-environment node */
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const html = fs.readFileSync(path.join(__dirname, "../public/landing_page.html"), "utf8");
const inlineScript = html.match(/<script>\s*([\s\S]*?)<\/script>/)[1];

function setup(isOffline) {
  const dom = new JSDOM(html, { runScripts: "outside-only", url: "https://example.com/landing_page.html" });
  const { window } = dom;
  const dialog = window.document.getElementById("maintenanceDialog");
  dialog.showModal = jest.fn();
  dialog.close = jest.fn(() => dialog.dispatchEvent(new window.Event("close")));
  window.isOffline = isOffline;
  window.eval(inlineScript);
  return { window, dialog, link: window.document.getElementById("enterApp") };
}

test("the online landing page keeps the app link working", () => {
  const { window, dialog, link } = setup(false);
  const click = new window.MouseEvent("click", { bubbles: true, cancelable: true });
  link.addEventListener("click", (event) => {
    expect(event.defaultPrevented).toBe(false);
    event.preventDefault();
  });
  link.dispatchEvent(click);
  expect(link.getAttribute("href")).toBe("/brokeragesAndAccounts");
  expect(dialog.showModal).not.toHaveBeenCalled();
  window.close();
});

test.each([true, undefined])("offline or unavailable settings (%s) open the maintenance dialog and restore focus", (setting) => {
  const { window, dialog, link } = setup(setting);
  const click = new window.MouseEvent("click", { bubbles: true, cancelable: true });
  link.dispatchEvent(click);
  expect(click.defaultPrevented).toBe(true);
  expect(dialog.showModal).toHaveBeenCalledTimes(1);
  window.document.getElementById("maintenanceClose").click();
  expect(dialog.close).toHaveBeenCalledTimes(1);
  expect(window.document.activeElement).toBe(link);
  window.close();
});
