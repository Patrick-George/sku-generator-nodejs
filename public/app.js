function copyWithSelection(text) {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.top = "0";
  area.style.left = "0";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.focus();
  area.select();
  area.setSelectionRange(0, area.value.length);
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

document.querySelectorAll("[data-copy]").forEach((el) => {
  el.addEventListener("click", async () => {
    const text = el.getAttribute("data-copy") || "";
    let copied = false;
    const framed = window.self !== window.top;
    if (!framed && navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        copied = true;
      } catch {
        copied = false;
      }
    }
    if (!copied) copied = copyWithSelection(text);
    if (!copied) return;
    const note = el.querySelector("small");
    if (!note) return;
    const old = note.textContent;
    note.textContent = "Copied";
    setTimeout(() => {
      note.textContent = old;
    }, 1600);
  });
});

document.querySelectorAll("[data-add-row]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const table = document.querySelector(btn.getAttribute("data-add-row"));
    const body = table && table.querySelector("tbody");
    if (!body) return;
    const row = body.querySelector("tr");
    const next = row ? row.cloneNode(true) : null;
    if (!next) return;
    next.querySelectorAll("input").forEach((input) => {
      if (input.type === "checkbox") {
        input.checked = false;
        return;
      }
      input.value = input.name === "order" ? String(body.querySelectorAll("tr").length + 1) : "";
    });
    body.appendChild(next);
  });
});

document.querySelectorAll("[data-catalog]").forEach((catalogForm) => {
  const base = catalogForm.dataset.catalog;
  const prefix = catalogForm.dataset.prefix;
  const input = document.querySelector(`#${prefix}-q`);
  const status = document.querySelector(`#${prefix}-status`);
  const suggest = document.querySelector(`#${prefix}-suggest`);
  const tbody = document.querySelector(`#${prefix}-rows`);
  const count = document.querySelector(`#${prefix}-count`);
  const pager = document.querySelector(`#${prefix}-pager`);
  let timer = 0;
  let active = -1;
  let suggestOpen = false;

  function moneyCell(label) {
    return label || "—";
  }

  const columns = (catalogForm.dataset.columns || "sku,part_number,rate,unit,status").split(",");
  const numeric = new Set((catalogForm.dataset.numeric || "").split(",").filter(Boolean));
  const emptyText = catalogForm.dataset.empty || "No items match this search.";
  const suggestEmpty = catalogForm.dataset.emptySuggest || "No matching items";

  function cellText(row, key) {
    if (key === "rate") return moneyCell(row.rate_label);
    if (key === "status") return row.status || "—";
    return row[key] || "—";
  }

  function renderRows(payload) {
    tbody.replaceChildren();
    if (!payload.rows.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = columns.length + 1;
      td.textContent = emptyText;
      tr.appendChild(td);
      tbody.appendChild(tr);
    }
    for (const row of payload.rows) {
      const tr = document.createElement("tr");
      const name = document.createElement("td");
      const link = document.createElement("a");
      link.href = `${base}/${encodeURIComponent(row.item_id)}`;
      link.textContent = row.name;
      name.appendChild(link);
      tr.appendChild(name);
      columns.forEach((key) => {
        const td = document.createElement("td");
        td.textContent = cellText(row, key);
        if (numeric.has(key)) td.classList.add("num");
        if (key === "status" && row.status === "inactive") td.classList.add("muted");
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    }
    const start = payload.rows.length ? (payload.page - 1) * payload.pageSize + 1 : 0;
    const end = payload.rows.length ? start + payload.rows.length - 1 : 0;
    count.textContent = `Showing ${start ? start + "–" + end : "0"} of ${payload.total}${payload.q ? ` for “${payload.q}”` : ""}`;
    pager.replaceChildren();
    const params = new URLSearchParams({ q: payload.q, status: payload.status });
    if (payload.page > 1) {
      params.set("page", String(payload.page - 1));
      const prev = document.createElement("a");
      prev.className = "btn";
      prev.href = `${base}?${params}`;
      prev.textContent = "Previous";
      pager.appendChild(prev);
    }
    const label = document.createElement("span");
    label.className = "muted";
    label.textContent = `Page ${payload.page} of ${payload.pages}`;
    pager.appendChild(label);
    if (payload.page < payload.pages) {
      params.set("page", String(payload.page + 1));
      const next = document.createElement("a");
      next.className = "btn";
      next.href = `${base}?${params}`;
      next.textContent = "Next";
      pager.appendChild(next);
    }
    const url = new URLSearchParams({ q: payload.q, status: payload.status, page: String(payload.page) });
    history.replaceState(null, "", `${base}?${url}`);
  }

  function renderSuggest(rows) {
    suggest.replaceChildren();
    active = -1;
    if (!input.value.trim()) {
      suggest.hidden = true;
      return;
    }
    if (!rows.length) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = suggestEmpty;
      suggest.appendChild(empty);
      suggest.hidden = false;
      return;
    }
    for (const row of rows) {
      const link = document.createElement("a");
      link.href = `${base}/${encodeURIComponent(row.item_id)}`;
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = row.name;
      const meta = document.createElement("span");
      meta.className = "meta";
      meta.textContent = [row.sku, row.part_number].filter(Boolean).join(" · ");
      const price = document.createElement("span");
      price.className = "price";
      price.textContent = row.rate || "";
      link.append(name, meta, price);
      suggest.appendChild(link);
    }
    suggest.hidden = false;
  }

  async function refresh(page) {
    const params = new URLSearchParams({
      q: input.value,
      status: status.value,
      page: String(page || 1),
    });
    const showSuggest = suggestOpen;
    const [list, hints] = await Promise.all([
      fetch(`${base}/search?${params}`).then((res) => res.json()),
      showSuggest && input.value.trim()
        ? fetch(`${base}/suggest?q=${encodeURIComponent(input.value)}&status=${encodeURIComponent(status.value)}`).then((res) => res.json())
        : Promise.resolve({ rows: [] }),
    ]);
    renderRows(list);
    if (showSuggest && suggestOpen) renderSuggest(hints.rows || []);
    else {
      suggest.replaceChildren();
      suggest.hidden = true;
      active = -1;
    }
  }

  input.addEventListener("input", () => {
    suggestOpen = true;
    clearTimeout(timer);
    timer = setTimeout(() => refresh(1), 80);
  });
  status.addEventListener("change", () => refresh(1));
  catalogForm.addEventListener("submit", (event) => {
    event.preventDefault();
    clearTimeout(timer);
    suggestOpen = false;
    suggest.replaceChildren();
    suggest.hidden = true;
    active = -1;
    refresh(1);
  });
  input.addEventListener("keydown", (event) => {
    const links = [...suggest.querySelectorAll("a")];
    if (event.key === "Escape") {
      suggest.hidden = true;
      return;
    }
    if (!links.length || suggest.hidden) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      active = event.key === "ArrowDown" ? Math.min(active + 1, links.length - 1) : Math.max(active - 1, 0);
      links.forEach((link, index) => link.classList.toggle("active", index === active));
      links[active].scrollIntoView({ block: "nearest" });
    }
    if (event.key === "Enter" && active >= 0) {
      event.preventDefault();
      window.location = links[active].href;
    }
  });
  document.addEventListener("click", (event) => {
    if (!catalogForm.contains(event.target)) suggest.hidden = true;
  });
});

document.querySelectorAll("[data-remove-row]").forEach((table) => {
  table.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-remove]");
    if (!btn) return;
    const row = btn.closest("tr");
    const body = table.querySelector("tbody");
    if (row && body && body.querySelectorAll("tr").length > 1) row.remove();
    else if (row) row.querySelectorAll("input").forEach((input) => { input.value = ""; });
  });
});
