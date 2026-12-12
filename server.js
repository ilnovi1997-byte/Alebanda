const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" },
});

app.use(express.static(path.join(__dirname, "public")));

// Nomi Perks
const BONUS_LIST = ["INIZIALI", "MINUTAGGIO", "FURTO", "SKIP"];
const MALUS_LIST = ["CANTALE", "CATEGORIA", "ZITTO", "4/5"];

// Nomi Squadre
let teamNames = {
  A: "Squadra Rossa",
  B: "Squadra Blu",
};

// Stato del Gioco
let buzzerQueue = [];
let scores = { A: 0, B: 0 };
let songsList = [];
let playedSongIds = [];
let currentSong = null;
let isPhase2Active = false;
let selectedCategories = [];
let completedRoundsCount = 0;
let turnIndex = 0;
let turnPattern = [];
let leadingTeam = "A";
let customStartTimes = {};
let customDurations = { phase1: null, categories: {} };
let currentActiveCategoryData = null;

let perksState = {
  A: {
    bonus: [false, false, false, false],
    malus: [false, false, false, false],
  },
  B: {
    bonus: [false, false, false, false],
    malus: [false, false, false, false],
  },
};

function getConnectedPlayersCount() {
  const counts = { A: 0, B: 0, total: 0 };
  for (const [, s] of io.sockets.sockets) {
    if (s.data && s.data.playerName) {
      counts.total++;
      if (s.data.teamKey === "B") counts.B++;
      else counts.A++;
    }
  }
  return counts;
}

function emitPlayersCount() {
  io.emit("playersCountUpdated", getConnectedPlayersCount());
}

io.on("connection", (socket) => {
  console.log(`🔌 Connesso: ${socket.id}`);

  socket.emit("initGameState", {
    buzzerQueue,
    scores,
    teamNames,
    progressCount: playedSongIds.length,
    totalSongs: songsList.length,
    currentSong,
    isPhase2Active,
    selectedCategories,
    completedRoundsCount,
    turnPattern,
    turnIndex,
    currentTurnTeam: turnPattern[turnIndex] || "A",
    perksState,
    customStartTimes,
    customDurations,
    currentActiveCategoryData,
    playersCount: getConnectedPlayersCount(),
  });

  socket.on("updateTeamNames", (names) => {
    if (names.A && names.A.trim()) teamNames.A = names.A.trim();
    if (names.B && names.B.trim()) teamNames.B = names.B.trim();
    io.emit("teamNamesUpdated", teamNames);
  });

  socket.on("registerPlayer", (data) => {
    if (!data) return;
    socket.data.playerName = (data.name || "Giocatore").trim();
    socket.data.teamKey = data.teamKey || "A";
    socket.data.team =
      teamNames[socket.data.teamKey] ||
      (socket.data.teamKey === "A" ? teamNames.A : teamNames.B);

    const existingEntry = buzzerQueue.find(
      (item) =>
        item.name.toLowerCase() === socket.data.playerName.toLowerCase() &&
        item.teamKey === socket.data.teamKey
    );
    if (existingEntry) {
      existingEntry.socketId = socket.id;
      existingEntry.team = socket.data.team;
      io.emit("buzzerQueueUpdated", buzzerQueue);
    }
    emitPlayersCount();
  });

  socket.on("leavePlayer", () => {
    const prevLen = buzzerQueue.length;
    buzzerQueue = buzzerQueue.filter((item) => item.socketId !== socket.id);
    socket.data.playerName = null;
    socket.data.teamKey = null;
    socket.data.team = null;
    if (buzzerQueue.length !== prevLen) {
      io.emit("buzzerQueueUpdated", buzzerQueue);
    }
    emitPlayersCount();
  });

  socket.on("pressBuzzer", (data) => {
    if (isPhase2Active || !currentSong) return;

    if (data && data.name) socket.data.playerName = data.name.trim();
    if (data && data.teamKey) {
      socket.data.teamKey = data.teamKey;
      socket.data.team = teamNames[data.teamKey];
    }

    const teamKey = socket.data.teamKey || (data && data.teamKey) || "A";
    const team = teamNames[teamKey] || "Senza Squadra";
    const name = socket.data.playerName || (data && data.name) || "Giocatore";

    const alreadyBuzzed = buzzerQueue.some(
      (item) =>
        item.socketId === socket.id ||
        (item.name.toLowerCase() === name.toLowerCase() &&
          item.teamKey === teamKey)
    );

    if (!alreadyBuzzed) {
      const now = new Date();
      const timeStr =
        now.toLocaleTimeString("it-IT", {
          hour12: false,
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }) +
        "." +
        String(now.getMilliseconds()).padStart(3, "0");

      buzzerQueue.push({
        socketId: socket.id,
        name: name,
        team: team,
        teamKey: teamKey,
        time: timeStr,
      });
      io.emit("buzzerQueueUpdated", buzzerQueue);
    }
  });

  socket.on("loadTop30Songs", (songs) => {
    if (!Array.isArray(songs)) return;
    songsList = songs;
    playedSongIds = [];
    currentSong = null;
    buzzerQueue = [];
    isPhase2Active = false;
    selectedCategories = [];
    completedRoundsCount = 0;
    turnIndex = 0;
    turnPattern = [];
    currentActiveCategoryData = null;

    io.emit("top30Reset", { totalSongs: songsList.length });
    io.emit("buzzerQueueUpdated", buzzerQueue);
  });

  socket.on("playNextRandomSong", () => {
    const remainingSongs = songsList.filter(
      (song) => !playedSongIds.includes(song.id)
    );

    if (remainingSongs.length === 0) {
      io.emit("top30Finished");
      return;
    }

    const randomIndex = Math.floor(Math.random() * remainingSongs.length);
    currentSong = remainingSongs[randomIndex];
    playedSongIds.push(currentSong.id);

    buzzerQueue = [];
    io.emit("buzzerQueueUpdated", buzzerQueue);

    io.emit("newSongExtracted", {
      song: currentSong,
      progressCount: playedSongIds.length,
      totalSongs: songsList.length,
    });
  });

  socket.on("resetBuzzerQueue", () => {
    buzzerQueue = [];
    io.emit("buzzerQueueUpdated", buzzerQueue);
  });

  socket.on("updateScore", ({ team, amount }) => {
    if (scores[team] !== undefined) {
      scores[team] = Math.max(0, scores[team] + amount);
      io.emit("scoreUpdated", scores);
    }
  });

  socket.on("startPhase2", (data) => {
    isPhase2Active = true;
    currentSong = null;
    buzzerQueue = [];
    completedRoundsCount = 0;

    if (data && (data.startingTeam === "A" || data.startingTeam === "B")) {
      leadingTeam = data.startingTeam;
    } else {
      leadingTeam = scores.B > scores.A ? "B" : "A";
    }
    const otherTeam = leadingTeam === "A" ? "B" : "A";

    turnPattern = [
      leadingTeam,
      otherTeam,
      otherTeam,
      leadingTeam,
      leadingTeam,
      otherTeam,
      otherTeam,
      leadingTeam,
      leadingTeam,
      otherTeam,
    ];

    turnIndex = 0;
    currentActiveCategoryData = null;

    io.emit("buzzerQueueUpdated", buzzerQueue);
    io.emit("phase2Started", {
      turnPattern,
      currentTurnTeam: turnPattern[turnIndex],
      turnIndex,
      selectedCategories,
      completedRoundsCount,
      perksState,
    });
  });

  // Cambio manuale libero del turno da parte dell'Host in qualsiasi momento
  socket.on("manualSwitchTurn", (data) => {
    if (!Array.isArray(turnPattern) || turnPattern.length === 0) {
      const first = leadingTeam || "A";
      const second = first === "A" ? "B" : "A";
      turnPattern = [
        first,
        second,
        second,
        first,
        first,
        second,
        second,
        first,
        first,
        second,
      ];
      turnIndex = 0;
    }
    if (turnIndex < 0) turnIndex = 0;

    const currentTurn = turnPattern[turnIndex] || "A";
    const targetTeam =
      data && (data.targetTeam === "A" || data.targetTeam === "B")
        ? data.targetTeam
        : currentTurn === "A"
        ? "B"
        : "A";

    if (turnIndex >= turnPattern.length) {
      turnPattern.push(targetTeam);
    } else {
      turnPattern[turnIndex] = targetTeam;
    }

    io.emit("turnManuallySwitched", {
      previousTurnTeam: currentTurn,
      newTurnTeam: targetTeam,
      newTurnTeamName: teamNames[targetTeam] || targetTeam,
      turnIndex,
      turnPattern,
    });
  });

  socket.on("categorySelectedWithShuffledSongs", (categoryData) => {
    const wasAlreadySelected = selectedCategories.includes(categoryData.id);
    if (!wasAlreadySelected) {
      selectedCategories.push(categoryData.id);
    }
    currentActiveCategoryData = {
      ...categoryData,
      reselected: wasAlreadySelected,
    };

    io.emit("categoryActivatedForAll", {
      category: currentActiveCategoryData,
      selectedCategories,
      wasAlreadySelected,
      currentTurnTeam: turnPattern[turnIndex] || "A",
    });
  });

  socket.on("categorySongsShuffled", (songs) => {
    if (currentActiveCategoryData && Array.isArray(songs)) {
      currentActiveCategoryData.songs = songs;
      io.emit("categorySongsUpdated", { songs });
    }
  });

  socket.on("categorySongPlaying", ({ songIndex, song }) => {
    io.emit("assistantCategorySongPlaying", { songIndex, song });
  });

  socket.on("skipCategorySong", ({ currentIndex, nextIndex, nextSong, team, teamName }) => {
    io.emit("categorySongSkipped", {
      currentIndex,
      nextIndex,
      nextSong,
      team,
      teamName: teamName || teamNames[team] || team,
    });
  });

  socket.on("finishCategoryRound", () => {
    turnIndex++;
    completedRoundsCount++;
    const nextTeam = turnPattern[turnIndex] || null;
    currentActiveCategoryData = null;

    if (!nextTeam) {
      let winnerText = "";
      let winnerKey = null;

      if (scores.A > scores.B) {
        winnerText = `🏆 ${teamNames.A} vince la partita con ${scores.A} punti!`;
        winnerKey = "A";
      } else if (scores.B > scores.A) {
        winnerText = `🏆 ${teamNames.B} vince la partita con ${scores.B} punti!`;
        winnerKey = "B";
      } else {
        winnerText = `🤝 Parità perfetta! Entrambe le squadre hanno totalizzato ${scores.A} punti!`;
        winnerKey = "DRAW";
      }

      io.emit("gameFinishedWinnerProclaimed", {
        winnerText,
        winnerKey,
        scores,
        teamNames,
      });
    } else {
      io.emit("returnToCategoryGrid", {
        turnIndex,
        completedRoundsCount,
        currentTurnTeam: nextTeam,
        selectedCategories,
      });
    }
  });

  socket.on("usePerk", ({ team, type, index, activeSongIndex }) => {
    if (perksState[team] && perksState[team][type] !== undefined) {
      const nextState = !perksState[team][type][index];
      perksState[team][type][index] = nextState;
      io.emit("perkUpdated", perksState);

      if (type === "bonus" && nextState === true) {
        if (index === 0) {
          io.emit("bonusInizialiActivated", {
            team,
            teamName: teamNames[team] || team,
            activeSongIndex: typeof activeSongIndex === "number" ? activeSongIndex : -1,
          });
        }

        if (index === 2) {
          if (!Array.isArray(turnPattern) || turnPattern.length === 0) {
            const first = leadingTeam || "A";
            const second = first === "A" ? "B" : "A";
            turnPattern = [
              first,
              second,
              second,
              first,
              first,
              second,
              second,
              first,
              first,
              second,
            ];
            turnIndex = 0;
          }
          if (turnIndex < 0) turnIndex = 0;

          const currentTurn = turnPattern[turnIndex] || "A";
          const newTurnTeam = currentTurn === "A" ? "B" : "A";

          if (turnIndex >= turnPattern.length) {
            turnPattern.push(newTurnTeam);
          } else {
            turnPattern[turnIndex] = newTurnTeam;
          }

          io.emit("turnChangedByFurto", {
            fromTeam: team,
            fromTeamName: teamNames[team] || team,
            previousTurnTeam: currentTurn,
            newTurnTeam,
            newTurnTeamName: teamNames[newTurnTeam] || newTurnTeam,
            turnIndex,
            turnPattern,
          });
        }

        if (index === 3) {
          io.emit("bonusSkipActivated", {
            team,
            teamName: teamNames[team] || team,
            activeSongIndex: typeof activeSongIndex === "number" ? activeSongIndex : -1,
          });
        }
      }
    }
  });

  socket.on("updateCategoryStartTime", ({ categoryId, newStartTime }) => {
    customStartTimes[categoryId] = parseInt(newStartTime, 10) || 0;
    io.emit("categoryStartTimeUpdated", {
      categoryId,
      newStartTime: customStartTimes[categoryId],
    });
  });

  socket.on("updateCustomDuration", ({ scope, categoryId, duration }) => {
    const val = duration === null || duration === "" || isNaN(parseInt(duration, 10))
      ? null
      : Math.max(1, parseInt(duration, 10));

    if (scope === "phase1") {
      customDurations.phase1 = val;
    } else if (scope === "category" && categoryId !== undefined) {
      if (val === null) delete customDurations.categories[categoryId];
      else customDurations.categories[categoryId] = val;
    }

    io.emit("customDurationUpdated", {
      scope,
      categoryId,
      duration: val,
      customDurations,
    });
  });

  socket.on("triggerTimerStart", (data) => {
    const seconds = data && data.duration ? parseInt(data.duration, 10) : 5;
    io.emit("startTimerOnClients", { duration: seconds });
  });

  socket.on("triggerTimerStop", () => {
    io.emit("stopTimerOnClients");
  });

  socket.on("resetFullGame", () => {
    scores = { A: 0, B: 0 };
    playedSongIds = [];
    currentSong = null;
    isPhase2Active = false;
    selectedCategories = [];
    completedRoundsCount = 0;
    currentActiveCategoryData = null;
    turnIndex = 0;
    turnPattern = [];
    buzzerQueue = [];
    customStartTimes = {};
    customDurations = { phase1: null, categories: {} };
    teamNames = { A: "Squadra Rossa", B: "Squadra Blu" };

    perksState = {
      A: {
        bonus: [false, false, false, false],
        malus: [false, false, false, false],
      },
      B: {
        bonus: [false, false, false, false],
        malus: [false, false, false, false],
      },
    };

    io.emit("gameResetCompleted", {
      scores,
      perksState,
      teamNames,
    });
  });

  socket.on("disconnect", () => {
    console.log(`❌ Disconnesso: ${socket.id}`);
    emitPlayersCount();
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, "0.0.0.0", () => {
  console.log(`🚀 ALEBANDA in ascolto su porta ${PORT}`);
});
