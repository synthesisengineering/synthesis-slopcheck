import {maxReportingRecords, reportingInput, reportingUrl} from "./reporting-sources.mjs";

export function setupReportingIntake(onChange) {
  const container = document.getElementById("reporting-records");
  const add = document.getElementById("add-reporting-record");
  const draft = document.getElementById("content");
  const rows = () => Array.from(container.children);
  let lastId = 1;

  function value(row) {
    const url = row.querySelector("[data-record-origin] a").getAttribute("href");
    return {
      name:row.querySelector("[data-record-name]").value.trim(),
      text:row.querySelector("[data-record-text]").value,
      ...(url ? {url} : {})
    };
  }
  const values = () => rows().map(value);
  const findSource = url => rows().find(row => value(row).url === url);

  function fill(row,record) {
    row.querySelector("[data-record-name]").value = record.name;
    row.querySelector("[data-record-text]").value = record.text;
    const origin = row.querySelector("[data-record-origin]");
    const link = origin.querySelector("a");
    const url = reportingUrl(record.url);
    origin.hidden = !url;
    origin.querySelector("[data-source-scope]").textContent = url && record.partial ? "This passage comes from a partial preview. Check it against the original." : "";
    if (url) {
      link.href = url;
      link.textContent = "Open source at " + new URL(url).hostname;
    } else {
      link.removeAttribute("href");
      link.textContent = "";
    }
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
    fill(row,{name:"",text:""});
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
  container.addEventListener("click",event => {
    if (!event.target.closest("[data-remove-origin]")) return;
    const row = event.target.closest("fieldset");
    const record = value(row);
    fill(row,{name:record.name,text:record.text});
    changed();
    row.querySelector("[data-record-name]").focus();
  });
  container.addEventListener("input",event => {
    const row = event.target.closest("fieldset");
    if (row) {
      const record = value(row);
      if (!record.name && !record.text && record.url) fill(row,{name:"",text:""});
    }
    changed();
  });
  draft.addEventListener("input",updateHint);
  return {
    container,
    names:() => values().filter(record => record.name && record.text.trim()).map(record => record.name),
    hasSource:url => Boolean(findSource(url)),
    attach({name,text,url,partial=false}) {
      const existing = findSource(url);
      if (existing) {
        existing.querySelector("[data-record-text]").focus();
        return;
      }
      const row = rows().find(row => {
        const record = value(row);
        return !record.name && !record.text && !record.url;
      });
      if (!row && rows().length >= maxReportingRecords) throw new RangeError("Remove a reporting record before adding another.");
      const recordRow = row || addRow();
      const names = new Set(values().map(record => record.name.toLowerCase().replace(/\s+/gu," ")));
      const base = name.trim().replace(/\s+/gu," ").slice(0,180);
      let title = base, n = 1;
      while (names.has(title.toLowerCase())) {
        const suffix = " (" + (++n) + ")";
        title = base.slice(0,180-suffix.length) + suffix;
      }
      fill(recordRow,{name:title,text,url,partial});
      changed();
      recordRow.querySelector("[data-record-text]").focus();
    },
    replace(records) {
      const first = container.firstElementChild;
      container.replaceChildren(first);
      lastId = 1;
      fill(first,{name:"",text:""});
      records.forEach((record,i) => fill(i ? addRow() : first,record));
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
