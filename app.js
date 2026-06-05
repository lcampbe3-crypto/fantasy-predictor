const VALUE_HIGH = 4.0;
const VALUE_LOW = 2.0;

const SLEEPER_PLAYERS_URL = "https://api.sleeper.app/v1/players/nfl";
const ADP_DATA_URL = "adp.json";
const FANTASY_POSITIONS = ["QB", "RB", "WR", "TE"];

let sleeperPlayers = [];
let adpPlayers = [];
let appReady = false;

function normalizeName(name) {
  return name
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/'/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function getPlayerDisplayName(player) {
  if (player.full_name) {
    return player.full_name.trim();
  }
  return `${player.first_name || ""} ${player.last_name || ""}`.trim();
}

function mapSleeperPlayer(player) {
  return {
    id: String(player.player_id),
    name: getPlayerDisplayName(player),
    position: player.position,
    team: player.team || "FA",
  };
}

function isFantasyPlayer(player) {
  if (!player || !FANTASY_POSITIONS.includes(player.position)) {
    return false;
  }
  if (player.active === false) {
    return false;
  }
  return getPlayerDisplayName(player).length > 0;
}

async function loadSleeperPlayers() {
  const response = await fetch(SLEEPER_PLAYERS_URL);

  if (!response.ok) {
    throw new Error("Failed to load player data from Sleeper.");
  }

  const playersById = await response.json();
  sleeperPlayers = Object.values(playersById).filter(isFantasyPlayer).map(mapSleeperPlayer);
}

async function loadAdpData() {
  const response = await fetch(ADP_DATA_URL);

  if (!response.ok) {
    throw new Error("Failed to load local ADP data (adp.json).");
  }

  const data = await response.json();

  if (!Array.isArray(data)) {
    throw new Error("adp.json must contain an array of player objects.");
  }

  adpPlayers = data;
}

function pickBestMatch(matches, query) {
  const exactMatches = matches.filter((player) => normalizeName(player.name) === query);
  if (exactMatches.length === 1) {
    return exactMatches[0];
  }
  if (exactMatches.length > 1) {
    return exactMatches.sort((a, b) => a.name.localeCompare(b.name))[0];
  }

  const startsWithMatches = matches.filter((player) =>
    normalizeName(player.name).startsWith(query)
  );
  const pool = startsWithMatches.length > 0 ? startsWithMatches : matches;

  return pool.sort((a, b) => {
    const lengthDiff = a.name.length - b.name.length;
    if (lengthDiff !== 0) {
      return lengthDiff;
    }
    return a.name.localeCompare(b.name);
  })[0];
}

function findAdpEntry(sleeperName) {
  const normalizedQuery = normalizeName(sleeperName);

  const exactMatch = adpPlayers.find(
    (entry) => normalizeName(entry.name) === normalizedQuery
  );
  if (exactMatch) {
    return exactMatch;
  }

  const matches = adpPlayers.filter((entry) => {
    const normalizedEntry = normalizeName(entry.name);
    return (
      normalizedEntry.includes(normalizedQuery) ||
      normalizedQuery.includes(normalizedEntry)
    );
  });

  if (matches.length === 0) {
    return null;
  }

  return pickBestMatch(matches, normalizedQuery);
}

function mergePlayerWithAdp(sleeperPlayer) {
  const adpEntry = findAdpEntry(sleeperPlayer.name);

  if (!adpEntry) {
    return {
      ...sleeperPlayer,
      projectedPoints: null,
      adp: null,
      hasAdpData: false,
    };
  }

  return {
    ...sleeperPlayer,
    projectedPoints: Number(adpEntry.projected_points),
    adp: Number(adpEntry.adp),
    hasAdpData: true,
  };
}

function findAndMergePlayer(query) {
  if (!appReady) {
    throw new Error("Player data is still loading. Please wait.");
  }

  const trimmedQuery = query.trim();
  if (!trimmedQuery) {
    throw new Error("Enter a player name to search.");
  }

  const normalizedQuery = normalizeName(trimmedQuery);
  const matches = sleeperPlayers.filter((player) =>
    normalizeName(player.name).includes(normalizedQuery)
  );

  if (matches.length === 0) {
    throw new Error(`No player found matching "${trimmedQuery}".`);
  }

  const sleeperMatch = pickBestMatch(matches, normalizedQuery);
  return mergePlayerWithAdp(sleeperMatch);
}

function calculateValueScore(projectedPoints, adp) {
  if (projectedPoints == null || adp == null || adp <= 0) {
    return null;
  }
  const score = projectedPoints / adp;
  return Math.round(score * 100) / 100;
}

function getVerdict(valueScore) {
  if (valueScore === null || Number.isNaN(valueScore)) {
    return { label: "N/A", className: "verdict--na" };
  }
  if (valueScore > VALUE_HIGH) {
    return { label: "Sleeper/Value", className: "verdict--sleeper" };
  }
  if (valueScore < VALUE_LOW) {
    return { label: "Bust", className: "verdict--bust" };
  }
  return { label: "Fair", className: "verdict--fair" };
}

function formatStat(value) {
  if (value == null || Number.isNaN(value)) {
    return "N/A";
  }
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function applyValueAndVerdictToRow(row, projectedPoints, adp) {
  const projectedCell = row.cells[2];
  const adpCell = row.cells[3];
  const valueCell = row.cells[4];
  const verdictEl = row.querySelector(".verdict");

  if (projectedPoints == null || adp == null) {
    projectedCell.textContent = "N/A";
    adpCell.textContent = "N/A";
    valueCell.textContent = "N/A";
    const verdict = getVerdict(null);
    verdictEl.textContent = verdict.label;
    verdictEl.className = verdict.className ? `verdict ${verdict.className}` : "verdict";
    return;
  }

  projectedCell.textContent = formatStat(projectedPoints);
  adpCell.textContent = formatStat(adp);

  const valueScore = calculateValueScore(projectedPoints, adp);
  valueCell.textContent = valueScore.toFixed(2);

  const verdict = getVerdict(valueScore);
  verdictEl.textContent = verdict.label;
  verdictEl.className = verdict.className ? `verdict ${verdict.className}` : "verdict";
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

function getTableBody() {
  return document.getElementById("player-table-body");
}

function isPlayerRow(row) {
  return (
    row.id !== "empty-state-row" &&
    row.id !== "no-results-row" &&
    row.classList.contains("player-row")
  );
}

function getPlayerRows() {
  return Array.from(getTableBody().querySelectorAll("tr")).filter(isPlayerRow);
}

function isPlayerAlreadyInTable(playerId) {
  return getPlayerRows().some((row) => row.dataset.playerId === String(playerId));
}

function getRowValueScore(row) {
  const raw = row.cells[4].textContent.trim();
  if (raw === "N/A" || raw === "—") {
    return -Infinity;
  }
  const score = parseFloat(raw, 10);
  return Number.isNaN(score) ? -Infinity : score;
}

function getPositionFilter() {
  return document.getElementById("position-filter").value;
}

function sortPlayerRows() {
  const tbody = getTableBody();
  const rows = getPlayerRows();

  rows.sort((a, b) => getRowValueScore(b) - getRowValueScore(a));
  rows.forEach((row) => tbody.appendChild(row));
}

function applyPositionFilter() {
  const filter = getPositionFilter();
  const rows = getPlayerRows();
  let visibleCount = 0;

  rows.forEach((row) => {
    const position = row.dataset.position.toLowerCase();
    const matches = filter === "all" || position === filter;
    row.hidden = !matches;
    if (matches) {
      visibleCount += 1;
    }
  });

  const noResultsRow = document.getElementById("no-results-row");
  if (noResultsRow) {
    const showNoResults = rows.length > 0 && visibleCount === 0;
    noResultsRow.hidden = !showNoResults;
  }
}

function refreshTableDisplay() {
  sortPlayerRows();
  applyPositionFilter();

  const noResultsRow = document.getElementById("no-results-row");
  if (noResultsRow) {
    getTableBody().appendChild(noResultsRow);
  }
}

function removeEmptyState() {
  const emptyRow = document.getElementById("empty-state-row");
  if (emptyRow) {
    emptyRow.remove();
  }
}

function addPlayerToTable(player) {
  const tbody = getTableBody();
  removeEmptyState();

  const row = document.createElement("tr");
  row.className = "player-row";
  row.dataset.position = player.position;
  row.dataset.playerId = player.id;
  row.dataset.team = player.team;
  row.dataset.hasAdp = player.hasAdpData ? "true" : "false";
  row.innerHTML = `
    <td class="player-cell">
      <span class="player-name">${escapeHtml(player.name)}</span>
      <span class="team-tag">${escapeHtml(player.team)}</span>
    </td>
    <td><span class="position-badge">${escapeHtml(player.position)}</span></td>
    <td class="num-cell">—</td>
    <td class="num-cell">—</td>
    <td class="value-score">—</td>
    <td class="verdict-cell"><span class="verdict">—</span></td>
  `;

  applyValueAndVerdictToRow(row, player.projectedPoints, player.adp);
  tbody.appendChild(row);
  refreshTableDisplay();
}

function setSearchStatus(message, isError = false) {
  const statusEl = document.getElementById("search-status");
  statusEl.textContent = message;
  statusEl.hidden = !message;
  statusEl.classList.toggle("search-status--error", isError);
}

function setSearchControlsEnabled(enabled) {
  const searchInput = document.getElementById("player-search");
  const searchBtn = document.getElementById("search-btn");
  searchInput.disabled = !enabled;
  searchBtn.disabled = !enabled;
}

async function handleSearchSubmit(event) {
  event.preventDefault();

  const searchInput = document.getElementById("player-search");
  const searchBtn = document.getElementById("search-btn");
  const playerName = searchInput.value;

  setSearchStatus("");

  searchBtn.disabled = true;
  searchBtn.textContent = "Searching…";
  searchInput.disabled = true;

  try {
    const player = findAndMergePlayer(playerName);

    if (isPlayerAlreadyInTable(player.id)) {
      throw new Error(`${player.name} is already in the table.`);
    }

    addPlayerToTable(player);
    searchInput.value = "";

    if (player.hasAdpData) {
      setSearchStatus(`Added ${player.name} (${player.position}, ${player.team}) with ADP data.`);
    } else {
      setSearchStatus(
        `Added ${player.name} (${player.position}, ${player.team}) — no ADP match in adp.json.`
      );
    }
  } catch (error) {
    setSearchStatus(error.message || "Search failed. Try again.", true);
  } finally {
    if (appReady) {
      searchBtn.disabled = false;
      searchInput.disabled = false;
    }
    searchBtn.textContent = "Search";
    searchInput.focus();
  }
}

async function initApp() {
  document.getElementById("search-form").addEventListener("submit", handleSearchSubmit);
  document.getElementById("position-filter").addEventListener("change", applyPositionFilter);

  setSearchControlsEnabled(false);
  setSearchStatus("Loading Sleeper players and local ADP data…");

  try {
    await Promise.all([loadSleeperPlayers(), loadAdpData()]);
    appReady = true;
    setSearchStatus(
      `Ready — ${sleeperPlayers.length.toLocaleString()} Sleeper players, ${adpPlayers.length.toLocaleString()} ADP entries.`
    );
    setSearchControlsEnabled(true);
  } catch (error) {
    setSearchStatus(
      error.message || "Could not load player data. Refresh to try again.",
      true
    );
  }
}

document.addEventListener("DOMContentLoaded", initApp);
