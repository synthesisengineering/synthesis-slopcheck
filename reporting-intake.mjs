import {maxReportingRecords, reportingInput} from "./reporting-sources.mjs";

export function setupReportingIntake(onChange) {
  const container = document.getElementById("reporting-records");
  const add = document.getElementById("add-reporting-record");
  const draft = document.getElementById("content");
  const rows = () => Array.from(container.children);
  let lastId = 1;

  function values() {
    return rows().map(row => ({
      name:row.querySelector("[data-record-name]").value.trim(),
      text:row.querySelector("[data-record-text]").value
    }));
  }

  function updateHint() {
    const sportsSchedule = /\b(?:kickoff|stadium|TV network)\b/i;
    document.getElementById("schedule-source-help").hidden =
      !sportsSchedule.test(draft.value) && !values().some(record => sportsSchedule.test(record.text));
  }
  function changed() {
    add.disabled = rows().length >= maxReportingRecords;
    updateHint();
    container.dispatchEvent(new Event("reporting-change"));
    onChange();
  }

  function addRow() {
    const number = ++lastId;
    const row = container.firstElementChild.cloneNode(true);
    const name = row.querySelector("[data-record-name]");
    const text = row.querySelector("[data-record-text]");
    const labels = row.querySelectorAll("label");
    name.id = "source-name-" + number;
    text.id = "source-text-" + number;
    name.value = text.value = "";
    row.querySelector("legend").textContent = "Reporting record " + number;
    row.querySelector("legend").classList.remove("visually-hidden");
    labels[0].htmlFor = name.id;
    labels[0].textContent = "Name of record " + number;
    labels[1].htmlFor = text.id;
    labels[1].textContent = "Passage from record " + number;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "link-button";
    remove.textContent = "Remove record " + number;
    remove.addEventListener("click", () => {
      row.remove();
      changed();
      add.focus();
    });
    row.append(remove);
    container.append(row);
    return row;
  }

  add.addEventListener("click", () => {
    const row = addRow();
    add.disabled = rows().length >= maxReportingRecords;
    row.querySelector("input").focus();
  });
  container.addEventListener("input",changed);
  draft.addEventListener("input",updateHint);
  return {
    container,
    names:() => values().filter(record => record.name && record.text.trim()).map(record => record.name),
    replace(records) {
      const first = container.firstElementChild;
      container.replaceChildren(first);
      lastId = 1;
      first.querySelector("[data-record-name]").value = first.querySelector("[data-record-text]").value = "";
      records.forEach((record,i) => {
        const row = i ? addRow() : first;
        row.querySelector("[data-record-name]").value = record.name;
        row.querySelector("[data-record-text]").value = record.text;
      });
      changed();
    },
    input() {
      const attached = [];
      const names = new Set();
      for (const [i,record] of values().entries()) {
        if (!record.name && !record.text.trim()) continue;
        const row = rows()[i];
        const folded = record.name.toLowerCase().replace(/\s+/gu," ");
        const repeated = names.has(folded);
        if (!record.name || !record.text.trim() || repeated) {
          row.querySelector(!record.name || repeated ? "[data-record-name]" : "[data-record-text]").focus();
          throw new Error(repeated ? "Give each reporting record a distinct name." :
            record.name ? "Paste the passage from “" + record.name + "” to compare it with your draft." :
            "Give the record a name so the writer can trace the evidence.");
        }
        names.add(folded);
        attached.push(record);
      }
      return reportingInput(attached);
    }
  };
}
