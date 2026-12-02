/* Decision tree functions */
var lockPlayerName = false;

function escapeText(value) {
	if (typeof escapeHtml === 'function') {
		return escapeHtml(value);
	}
	return String(value == null ? '' : value)
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

function onchange() {
	    saveData();
}

function saveData() {
	storage = {};
	if (window.localStorage.getItem(sessionId)) {
		storage = JSON.parse(window.localStorage.getItem(sessionId));
	}

	var tree = typeof liveGameTree === 'function' ? liveGameTree() : null;
	var factors = tree && tree.factors ? tree.factors : {};
	var boundaries = tree && tree.boundaries ? tree.boundaries : {};
	if (tree && tree.predictions) {
		predictions = Object.assign({}, predictions, tree.predictions);
	}

	try {
		storage.factors = factors;
		storage.boundaries = boundaries;
		storage.predictions = predictions;
		storage.playerName = player_name;
		storage.attempt = attempt;
	} catch(err) {
		console.log("Error saving data");
		console.log(err);
	}

	window.localStorage.setItem(sessionId,JSON.stringify(storage));
}

// Show which fixed evaluation set (E01-E20) this session scores against.
function updateEvalSetLabel() {
	var el = document.getElementById('eval-set-label');
	if (!el) {
		return;
	}
	var id = (typeof evalSetId !== 'undefined' && evalSetId) ? String(evalSetId) : '';
	var match = id.match(/^E0*(\d+)$/);
	if (!match) {
		el.textContent = '';
		el.hidden = true;
		return;
	}
	el.textContent = 'Evaluation set ' + match[1];
	el.hidden = false;
}

var resultSyncedIds = {};

function sendResult(result, options) {
    var opts = options || {};
    $.ajax({
        url: '/result',
        type: 'POST',
        contentType: 'application/json',
        data: JSON.stringify(result),
        dataType: 'json',
        success: function(response) {
            resultSyncedIds[result.id] = true;
            console.log('Request successful:', response);
        },
        error: function(xhr, status, error) {
            console.error('Request failed:', status, error, xhr && xhr.responseText);
            if (opts.silent) {
                return;
            }
            var reason = (xhr && xhr.responseText) ? String(xhr.responseText).slice(0, 160) : (error || status);
            var text = 'Your score could not be saved to the server (' + reason +
              '). It is kept in this browser and will be retried when you reopen the session.';
            if (typeof gameAlert === 'function') {
                gameAlert(text);
            } else {
                alert(text);
            }
        }
    });
}

// Evaluations are also kept in localStorage. If one never reached the server
// (outage, rejected payload, rate limit) send it again; the server upserts by id.
function resubmitUnsyncedResults(serverRows) {
    if (typeof replayOnly !== 'undefined' && replayOnly) {
        return;
    }
    var local = (typeof storage !== 'undefined' && storage && storage.results) ? storage.results : [];
    if (!local.length) {
        return;
    }
    var onServer = {};
    (serverRows || []).forEach(function(row) {
        if (row && row.id) {
            onServer[row.id] = true;
        }
    });
    local.forEach(function(item) {
        if (!item || !item.id || onServer[item.id] || resultSyncedIds[item.id]) {
            return;
        }
        if (item.sessionId && String(item.sessionId) !== String(sessionId)) {
            return;
        }
        resultSyncedIds[item.id] = true;
        sendResult(item, { silent: true });
    });
}

function saveResult() {
	if (resultId || (typeof replayOnly !== 'undefined' && replayOnly)) {
		console.log("Not saving result, view only");
		return null;
	}
	try {
	storage = JSON.parse(window.localStorage.getItem(sessionId) || '{}');
	} catch (err) {
		storage = storage || {};
	}
	if (!storage.results) {
		storage.results = [];
	}

	var result = {};
	var nameCheck = typeof validatePlayerName === 'function'
		? validatePlayerName(storage.playerName || player_name)
		: { ok: true, name: storage.playerName || player_name };
	if (!nameCheck.ok) {
		alert(nameCheck.error || 'Invalid team name');
		return null;
	}
	result.playerName = nameCheck.name;
	result.date = new Date().getTime();
	result.id = CryptoJS.MD5(String(result.playerName || 'Team') + result.date).toString();
	result.cardSet = 'group1';
	result.sessionId = sessionId;
	result.evalSetId = (typeof evalSetId === 'undefined') ? null : evalSetId;

	result.tree = {};
	result.tree.factors = storage.factors;
	result.tree.boundaries = storage.boundaries;
	result.tree.predictions = storage.predictions;

	var written = document.getElementById('written-confidence');
	result.writtenConfidence = written && written.value !== '' ? Number(written.value) : null;
	result.confidences = Object.assign({}, confidences);
	result.confidences.written = result.writtenConfidence;
	result.result = results;

	result.score = results.score;
	result.vsHybrid = results.vsHybrid;
	result.vsMachine = results.vsMachine;

	attempt = (attempt || 0) + 1;
	storage.attempt = attempt;
	result.attempt = attempt;

	delete result.result.score;
	delete result.result.vsMachine;
	delete result.result.vsHybrid;

	// Keep a local copy so the in-game session board can show this score
	// even when leaderboard APIs are briefly unavailable.
	storage.results.push(result);
	storage.playerName = result.playerName;
	player_name = result.playerName;
	window.localStorage.setItem(sessionId, JSON.stringify(storage));

	// Always persist completed evaluations (including teachers). Replay-only
	// views never call saveResult(), so they will not hit this path.
	sendResult(result);
	return result;
}

function syncPlayerWelcome() {
	var welcome = document.getElementById('playerWelcome');
	var change = document.getElementById('changeName');
	var name = (typeof player_name === 'string' ? player_name : '').trim();
	if (welcome) {
		if (name && name !== 'Team') {
			welcome.textContent = 'Welcome ' + name;
			welcome.style.display = 'inline';
		} else {
			welcome.textContent = '';
			welcome.style.display = 'none';
		}
	}
	if (change && !lockPlayerName) {
		change.style.display = (name && name !== 'Team') ? '' : 'none';
	}
}

/** Open the evaluation team-name step (pretty UI) instead of window.prompt. */
function changeName() {
	if (lockPlayerName) {
		return;
	}
	if (typeof setPlayMode === 'function') {
		setPlayMode('evaluation', { force: true });
	}
	if (typeof setEvalFlowChrome === 'function') {
		setEvalFlowChrome('team');
	}
	var input = document.getElementById('eval-team-name');
	if (input && player_name && String(player_name).trim() && String(player_name).trim() !== 'Team') {
		input.value = String(player_name).trim();
	}
	if (input) {
		setTimeout(function() { input.focus(); }, 0);
	}
}


function getQueryParam(param) {
    const urlParams = new URLSearchParams(window.location.search);
    return urlParams.get(param);
  }

function processLoad(storage) {
	if (resultId) {
		document.getElementById("confidence-user").innerHTML = storage.confidences.player + "%";
		document.getElementById("confidence-stoopid-ai").innerHTML = storage.confidences.machine + "%";
		document.getElementById("confidence-hybrid").innerHTML = storage.confidences.hybrid + "%";
	}
	try {
		var factors = storage.factors;
		var boundaries = storage.boundaries;
		predictions = storage.predictions;
		player_name = storage.playerName;
		lockPlayerName = storage.lockPlayerName;
		if (lockPlayerName) {
			document.getElementById('changeName').style.display = "none";
		}
		attempt = storage.attempt;
		if (storage.lastEvaluatedTreeFingerprint && typeof lastEvaluatedTreeFingerprint !== 'undefined') {
			lastEvaluatedTreeFingerprint = storage.lastEvaluatedTreeFingerprint;
		}
		if (typeof leaderboardReplayOnly !== 'undefined') {
			leaderboardReplayOnly = !!storage.leaderboardReplayOnly;
		}
		// Team name is collected in the evaluation flow UI — never prompt on load.
		if (!storage.playerName) {
	      player_name = '';
	      syncPlayerWelcome();
	    } else {
	      var existing = typeof validatePlayerName === 'function'
	        ? validatePlayerName(player_name)
	        : { ok: true, name: player_name };
	      if (!existing.ok) {
	        player_name = '';
	        storage.playerName = '';
	      } else {
	        player_name = existing.name;
	      }
	      syncPlayerWelcome();
	    }

		if (window.gameTree && typeof window.gameTree.fromGameTree === 'function') {
			window.gameTree.fromGameTree({
				factors: factors || {},
				boundaries: boundaries || {},
				predictions: predictions || {}
			});
		}
	} catch (err) {

	}
}

function loadLeaderboardData() {
	var userId = getQueryParam('userId');

	if (userId) {
		lockPlayerName = true;
		if (window.localStorage.getItem(sessionId)) {
			storage = JSON.parse(window.localStorage.getItem(sessionId));
			if (storage.playerName == userId) {
				//Do nothing
			} else {
				storage = {};
				storage.playerName = userId;
				storage.attempt = 0;
				storage.lockPlayerName = true;
				window.localStorage.setItem(sessionId,JSON.stringify(storage));
			}
		} else {
			storage = {};
			storage.playerName = userId;
			storage.attempt = 0;
			storage.lockPlayerName = true;
			window.localStorage.setItem(sessionId,JSON.stringify(storage));
		}
 	}
	if (!window.localStorage.getItem(sessionId) && resultId == "") {
		storage = storage || {};
		storage.playerName = storage.playerName || '';
		storage.attempt = storage.attempt || 0;
		player_name = storage.playerName || '';
		syncPlayerWelcome();
		saveData();
		loadLeaderboards();
		return;
	}
	if (resultId) {
		$('#title').html("ODI Machine learning game (tutor mode)")
		$.getJSON('/result/' + resultId, function(data) {
			storage = data;
			storage.results = [];
			var temp = {};
			temp.id = data.id;
			storage.results.push(temp);
			storage.factors = data.tree.factors;
			storage.boundaries = data.tree.boundaries;
			storage.predictions = data.tree.predictions;
			confidences = data.confidences;
			if (data.evalSetId) {
				evalSetId = data.evalSetId;
				updateEvalSetLabel();
			}
			window.localStorage.setItem(sessionId,JSON.stringify(data));
			processLoad(storage);
			loadLeaderboards();
  		});
	} else if (isTutor) {
		$('#title').html("ODI Machine learning game (tutor mode)");
		player_name = '<span style="color:red">Tutor</span>';
		$('#playerWelcome').text("Welcome " + player_name);
  		$('#playerWelcome').css("display","inline");
  		storage = JSON.parse(window.localStorage.getItem(sessionId));
		processLoad(storage);
		loadLeaderboards();
	} else {
		storage = JSON.parse(window.localStorage.getItem(sessionId));
		processLoad(storage);
		loadLeaderboards();
	}
}

var browseDownloadState = {
	indexes: [],
	allowPdf: false,
	sourceSet: null,
	csvObjectUrl: null
};

function setBrowseModalTab(tabId) {
	var id = tabId || 'browse-cards';
	document.querySelectorAll('[data-browse-tab]').forEach(function(btn) {
		var active = btn.getAttribute('data-browse-tab') === id;
		btn.classList.toggle('selected', active);
		btn.setAttribute('aria-selected', active ? 'true' : 'false');
	});
	var frame = document.getElementById('cluster-browse-frame');
	try {
		if (frame && frame.contentWindow && typeof frame.contentWindow.showEmbedTab === 'function') {
			frame.contentWindow.showEmbedTab(id);
		}
	} catch (err) {}
}

function csvEscape(value) {
	var text = value === undefined || value === null ? '' : String(value);
	if (/[",\n\r]/.test(text)) {
		return '"' + text.replace(/"/g, '""') + '"';
	}
	return text;
}

function resolveBrowseCards(indexes) {
	var byIndex = {};
	var sources = [];
	if (browseDownloadState.sourceSet && browseDownloadState.sourceSet.length) {
		sources.push(browseDownloadState.sourceSet);
	}
	if (typeof cards !== 'undefined') {
		sources.push(cards.trainingSet, cards.testSet, cards.evaluationSet);
	}
	sources.forEach(function(set) {
		(set || []).forEach(function(card) {
			if (card && card.index !== undefined && card.index !== null) {
				byIndex[String(card.index)] = card;
			}
		});
	});
	return (indexes || []).map(function(id) {
		return byIndex[String(id)];
	}).filter(Boolean);
}

function buildBrowseCardsCsv(cardList) {
	var features = window.GAME_FEATURES || [];
	var header = ['Card'].concat(features.map(function(feature) {
		return feature.label || feature.column;
	})).concat(['City']);
	var lines = [header.map(csvEscape).join(',')];
	(cardList || []).forEach(function(card) {
		var row = [card.index].concat(features.map(function(feature) {
			return card[feature.column];
		})).concat([card.city || '']);
		lines.push(row.map(csvEscape).join(','));
	});
	return lines.join('\n');
}

function syncBrowseDownloads() {
	var csvLink = document.getElementById('browse-download-csv');
	var pdfLink = document.getElementById('browse-download-pdf');
	var downloadRoot = document.querySelector('.cluster-browse-download');
	if (!csvLink) return;

	var cardList = resolveBrowseCards(browseDownloadState.indexes);
	var csv = buildBrowseCardsCsv(cardList);
	if (browseDownloadState.csvObjectUrl) {
		URL.revokeObjectURL(browseDownloadState.csvObjectUrl);
	}
	browseDownloadState.csvObjectUrl = URL.createObjectURL(new Blob([csv], {
		type: 'text/csv;charset=utf-8'
	}));
	csvLink.href = browseDownloadState.csvObjectUrl;
	csvLink.download = browseDownloadState.allowPdf ? 'cards.csv' : 'cluster-cards.csv';
	csvLink.classList.toggle('is-disabled', !cardList.length);

	if (pdfLink) {
		if (browseDownloadState.allowPdf) {
			pdfLink.removeAttribute('hidden');
			pdfLink.href = '/data/pdfs/Group_1.pdf';
			pdfLink.setAttribute('download', 'cards.pdf');
		} else {
			pdfLink.setAttribute('hidden', '');
			pdfLink.removeAttribute('href');
		}
	}
	if (downloadRoot) {
		downloadRoot.classList.toggle('pdf-available', !!browseDownloadState.allowPdf);
	}
}

function openBrowseModal(indexes, title, options) {
	var opts = options || {};
	var list = (indexes || []).filter(function(n) { return n !== undefined && n !== null && n !== ''; });
	if (!list.length) {
		if (typeof gameAlert === 'function') {
			gameAlert('No cards to browse in this cluster yet.');
		} else {
			alert('No cards to browse in this cluster yet.');
		}
		return;
	}
	browseDownloadState.indexes = list.slice();
	browseDownloadState.allowPdf = !!opts.allowPdf;
	browseDownloadState.sourceSet = opts.sourceSet || null;
	syncBrowseDownloads();

	var indexNumbersString = list.join(',');
	var url = '/browse?embed=1&cards=' + encodeURIComponent(indexNumbersString);
	var modal = document.getElementById('cluster-browse-modal');
	var frame = document.getElementById('cluster-browse-frame');
	if (modal && frame && typeof modal.showModal === 'function') {
		setBrowseModalTab('browse-cards');
		frame.onload = function() {
			setBrowseModalTab('browse-cards');
		};
		frame.src = url;
		modal.showModal();
		return;
	}
	window.open('/browse?cards=' + encodeURIComponent(indexNumbersString), '_blank');
}

function indexesFromDropzone(path) {
	var box = document.getElementById('box_' + path);
	var ids = [];
	if (box) {
		box.querySelectorAll('card').forEach(function(el) {
			var id = el.id || '';
			var match = id.match(/^b(\d+)$/);
			if (match) {
				ids.push(match[1]);
			}
		});
	}
	return ids;
}

function browseCluster(cluster, event) {
	if (event && event.preventDefault) {
	event.preventDefault();
	}
	if (typeof currentPlayMode !== 'undefined' && currentPlayMode === 'test') {
		return;
	}
	if (typeof assignBoxes === 'function' && typeof cards !== 'undefined' && cards.trainingSet) {
		assignBoxes(cards.trainingSet);
	}
	var set = (typeof cards !== 'undefined' && cards.trainingSet) ? cards.trainingSet : [];
	var fromDom = indexesFromDropzone(cluster);
	var fromModel = set.filter(function(item) { return item.box === cluster; }).map(function(item) {
		return item.index;
	});
	var seen = {};
	var merged = [];
	fromDom.concat(fromModel).forEach(function(id) {
		var key = String(id);
		if (!seen[key]) {
			seen[key] = true;
			merged.push(id);
		}
	});
	openBrowseModal(merged, 'Browse cluster', {
		allowPdf: false,
		sourceSet: set
	});
}

function browseAllCards(event) {
	if (event && event.preventDefault) {
		event.preventDefault();
	}
	if (typeof currentPlayMode !== 'undefined' && currentPlayMode === 'test') {
		return;
	}
	var cfg = (typeof activeDeckConfig === 'function') ? activeDeckConfig() : {
		set: (typeof cards !== 'undefined' && cards.trainingSet) ? cards.trainingSet : [],
		boxId: 'training-set',
		color: 'b'
	};
	var set = cfg.set || [];
	var indexes = set.map(function(item) { return item.index; });
	if (!indexes.length) {
		var deck = document.getElementById(cfg.boxId || 'training-set');
		if (deck) {
			var prefix = cfg.color || 'b';
			var re = new RegExp('^' + prefix + '(\\d+)$');
			deck.querySelectorAll('card').forEach(function(el) {
				var match = (el.id || '').match(re);
				if (match) {
					indexes.push(match[1]);
				}
			});
		}
	}
	openBrowseModal(indexes, 'Browse cards', {
		allowPdf: true,
		sourceSet: set
	});
}

function closeClusterBrowse() {
	var modal = document.getElementById('cluster-browse-modal');
	var frame = document.getElementById('cluster-browse-frame');
	if (modal && modal.open) {
		modal.close();
	}
	if (frame) {
		frame.src = 'about:blank';
	}
	document.querySelectorAll('.cluster-browse-download-menu').forEach(function(menu) {
		menu.setAttribute('hidden', '');
	});
	document.querySelectorAll('[data-browse-download-toggle]').forEach(function(btn) {
		btn.setAttribute('aria-expanded', 'false');
	});
	if (browseDownloadState.csvObjectUrl) {
		URL.revokeObjectURL(browseDownloadState.csvObjectUrl);
		browseDownloadState.csvObjectUrl = null;
	}
}

var DECK_ROLLED_PREF_KEY = 'deckRolled';
var EVAL_COLLAPSED_PREF_KEY = 'evalResultsCollapsed';

function isDeckRolled() {
	var deck = document.querySelector('.game-training-deck');
	return !!(deck && deck.classList.contains('is-deck-rolled'));
}

function setDeckRolled(rolled) {
	var deck = document.querySelector('.game-training-deck');
	var btn = document.querySelector('[data-deck-roll]');
	var label = document.querySelector('[data-deck-roll-label]');
	var next = !!rolled;
	if (deck) {
		deck.classList.toggle('is-deck-rolled', next);
	}
	if (btn) {
		btn.setAttribute('aria-expanded', next ? 'false' : 'true');
		btn.title = next ? 'Expand cards' : 'Roll up cards to save space';
	}
	if (label) {
		label.textContent = next ? 'Expand cards' : 'Roll up cards';
	}
	try {
		window.localStorage.setItem(DECK_ROLLED_PREF_KEY, next ? '1' : '0');
	} catch (err) {}
}

function syncDeckRolledFromStorage() {
	var preferred = false;
	try {
		preferred = window.localStorage.getItem(DECK_ROLLED_PREF_KEY) === '1';
	} catch (err) {}
	setDeckRolled(preferred);
}

function isEvalResultsCollapsed() {
	var chrome = document.querySelector('.game-deck-chrome');
	return !!(chrome && chrome.classList.contains('is-eval-collapsed'));
}

function syncEvalCompactScore(html) {
	var compact = document.querySelector('[data-eval-compact-score]');
	var panel = document.querySelector('.game-eval-compact');
	if (!compact) return;
	var content = html;
	if (content === undefined) {
		var status = document.getElementById('evaluationStatus');
		content = status && !status.classList.contains('hidden') ? status.innerHTML : '';
	}
	if (!content && typeof results !== 'undefined' && results && (results.score || results.score === 0)) {
		content = 'Your score: <strong>' + results.score + '</strong>';
	}
	compact.innerHTML = content || '';
	if (panel) {
		panel.setAttribute('aria-hidden', content ? 'false' : 'true');
	}
}

function setEvalResultsCollapsible(canCollapse) {
	var chrome = document.querySelector('.game-deck-chrome');
	if (chrome) {
		chrome.classList.toggle('is-eval-collapsible', !!canCollapse);
	}
}

function setEvalResultsCollapsed(collapsed, options) {
	options = options || {};
	var chrome = document.querySelector('.game-deck-chrome');
	var btn = document.querySelector('[data-eval-results-toggle]');
	var label = document.querySelector('[data-eval-results-label]');
	var canCollapse = options.force || (typeof evalFlowPhase === 'undefined') || evalFlowPhase === 'done';
	var next = !!collapsed && canCollapse;
	setEvalResultsCollapsible(canCollapse);
	if (chrome) {
		chrome.classList.toggle('is-eval-collapsed', next);
	}
	if (btn) {
		btn.setAttribute('aria-expanded', next ? 'false' : 'true');
		btn.title = next ? 'Expand evaluation panel' : 'Compress evaluation panel';
	}
	if (label) {
		label.textContent = next ? 'Expand evaluation panel' : 'Compress evaluation panel';
	}
	if (next) {
		syncEvalCompactScore();
	}
	if (!options.skipPersist && canCollapse) {
		try {
			window.localStorage.setItem(EVAL_COLLAPSED_PREF_KEY, next ? '1' : '0');
		} catch (err) {}
	}
}

function syncEvalResultsCollapsedFromStorage() {
	var preferred = false;
	try {
		preferred = window.localStorage.getItem(EVAL_COLLAPSED_PREF_KEY) === '1';
	} catch (err) {}
	var canCollapse = typeof evalFlowPhase === 'undefined' || evalFlowPhase === 'done';
	setEvalResultsCollapsible(canCollapse);
	setEvalResultsCollapsed(preferred && canCollapse, { skipPersist: true });
}

window.setDeckRolled = setDeckRolled;
window.isDeckRolled = isDeckRolled;
window.syncDeckRolledFromStorage = syncDeckRolledFromStorage;
window.setEvalResultsCollapsed = setEvalResultsCollapsed;
window.isEvalResultsCollapsed = isEvalResultsCollapsed;
window.syncEvalResultsCollapsedFromStorage = syncEvalResultsCollapsedFromStorage;
window.syncEvalCompactScore = syncEvalCompactScore;

document.addEventListener('click', function(event) {
	var newGroupBtn = event.target.closest('[data-new-group-submission]');
	if (newGroupBtn) {
		if (event.preventDefault) {
			event.preventDefault();
		}
		startFreshGroupSubmission();
		return;
	}
	var scoreGuideToggle = event.target.closest('[data-score-guide-toggle]');
	if (scoreGuideToggle) {
		if (event.preventDefault) {
			event.preventDefault();
		}
		var lbFloat = document.querySelector('.game-session-lb-float');
		var guideLabel = document.querySelector('[data-score-guide-label]');
		if (lbFloat) {
			var collapsed = !lbFloat.classList.contains('is-score-guide-collapsed');
			lbFloat.classList.toggle('is-score-guide-collapsed', collapsed);
			scoreGuideToggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
			scoreGuideToggle.title = collapsed ? 'Show score guide' : 'Hide score guide';
			if (guideLabel) {
				guideLabel.textContent = collapsed ? 'Show score guide' : 'Hide score guide';
			}
		}
		return;
	}
	var evalResultsToggle = event.target.closest('[data-eval-results-toggle]');
	if (evalResultsToggle) {
		if (event.preventDefault) {
			event.preventDefault();
		}
		setEvalResultsCollapsed(!isEvalResultsCollapsed());
		return;
	}
	var compactReplay = event.target.closest('[data-eval-compact-replay]');
	if (compactReplay) {
		if (event.preventDefault) {
			event.preventDefault();
		}
		var rerun = document.getElementById('rerunEvaluation');
		if (rerun && !rerun.classList.contains('hidden')) {
			rerun.click();
		}
		return;
	}
	var rollBtn = event.target.closest('[data-deck-roll]');
	if (rollBtn) {
		if (event.preventDefault) {
			event.preventDefault();
		}
		setDeckRolled(!isDeckRolled());
		return;
	}
	if (event.target.closest('[data-bring-cards-back]')) {
		if (event.preventDefault) {
			event.preventDefault();
		}
		var cfg = (typeof activeDeckConfig === 'function') ? activeDeckConfig() : null;
		if (cfg && typeof returnCards === 'function' && cfg.set) {
			returnCards(cfg.set, cfg.boxId, cfg.color);
		}
		if (typeof hideRunSummaryPanel === 'function') {
			hideRunSummaryPanel();
		}
		return;
	}
	var summaryView = event.target.closest('[data-summary-view]');
	if (summaryView) {
		if (event.preventDefault) {
			event.preventDefault();
		}
		if (typeof setRunSummaryView === 'function') {
			setRunSummaryView(summaryView.getAttribute('data-summary-view'));
		}
		return;
	}
	if (event.target.closest('[data-run-test]')) {
		if (event.preventDefault) {
			event.preventDefault();
		}
		if (typeof startGuidedTest === 'function') {
			startGuidedTest();
		}
		return;
	}
	if (event.target.closest('[data-enter-evaluation]')) {
		if (event.preventDefault) {
			event.preventDefault();
		}
		if (typeof setPlayMode === 'function') {
			setPlayMode('evaluation');
		}
		return;
	}
	if (event.target.closest('[data-back-to-training]')) {
		if (event.preventDefault) {
			event.preventDefault();
		}
		if (typeof setPlayMode === 'function') {
			setPlayMode('training', { force: true });
		}
		if (typeof returnCardsInstant === 'function' && typeof cards !== 'undefined') {
			returnCardsInstant(cards.trainingSet, 'training-set', 'b');
			returnCardsInstant(cards.testSet, 'test-set', 'p');
		}
		if (typeof hideRunSummaryPanel === 'function') {
			hideRunSummaryPanel();
		}
		return;
	}
	if (event.target.closest('[data-browse-all-cards]')) {
		browseAllCards(event);
		return;
	}
	var browse = event.target.closest('[data-browse-cluster]');
	if (browse) {
		browseCluster(browse.getAttribute('data-browse-cluster') || '', event);
		return;
	}
	var browseTab = event.target.closest('[data-browse-tab]');
	if (browseTab) {
		if (event.preventDefault) {
			event.preventDefault();
		}
		setBrowseModalTab(browseTab.getAttribute('data-browse-tab'));
		return;
	}
	var downloadToggle = event.target.closest('[data-browse-download-toggle]');
	if (downloadToggle) {
		if (event.preventDefault) {
			event.preventDefault();
		}
		syncBrowseDownloads();
		var menu = downloadToggle.parentNode && downloadToggle.parentNode.querySelector('.cluster-browse-download-menu');
		if (menu) {
			var open = menu.hasAttribute('hidden');
			if (open) {
				menu.removeAttribute('hidden');
			} else {
				menu.setAttribute('hidden', '');
			}
			downloadToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
		}
		return;
	}
	if (event.target.closest('#browse-download-csv.is-disabled')) {
		if (event.preventDefault) {
			event.preventDefault();
		}
		return;
	}
	var downloadRoot = event.target.closest('.cluster-browse-download');
	if (!downloadRoot) {
		document.querySelectorAll('.cluster-browse-download-menu').forEach(function(menu) {
			menu.setAttribute('hidden', '');
		});
		document.querySelectorAll('[data-browse-download-toggle]').forEach(function(btn) {
			btn.setAttribute('aria-expanded', 'false');
		});
	}
	if (event.target.closest('[data-cluster-browse-close]')) {
		closeClusterBrowse();
	}
});

function updatePredictions() {
	if (typeof liveGameTree === 'function') {
		var tree = liveGameTree();
		predictions = Object.assign({}, predictions, tree.predictions || {});
	}
	if (typeof cards !== 'undefined' && cards.trainingSet) {
    updateConfidence(cards.trainingSet);
	}
    saveData();
}
function addBranch(branch) {
	$('.'+branch).show();
	$('.'+branch+'_invert').hide();
}

function renderLeaderboard(data, prefix) {
  resultsCount = data.length;
  var rows = (data || []).slice().sort(function(a, b) {
    return Number(b.score) - Number(a.score);
  });

  if (prefix === 'session') {
    resubmitUnsyncedResults(rows);
    var sessionBody = document.getElementById('session-leaderboard-body');
    if (!sessionBody) return;
    sessionBody.innerHTML = '';
    var pendingName = (typeof sessionPendingTeam !== 'undefined' && sessionPendingTeam && sessionPendingTeam.name)
      ? String(sessionPendingTeam.name).trim().toLowerCase()
      : '';
    var pendingMatched = false;
    rows.forEach(function(item) {
      indexSessionLeaderboardResult(item);
      try {
        for (var j = 0; j < storage.results.length; j++) {
          if (storage.results[j].id == item.id) {
            indexSessionLeaderboardResult(storage.results[j]);
            if (!item.tree && storage.results[j].tree) {
              item = Object.assign({}, item, { tree: storage.results[j].tree, confidences: storage.results[j].confidences || item.confidences });
              indexSessionLeaderboardResult(item);
            }
            item.playerName = item.playerName || storage.playerName;
          }
        }
      } catch (err) {}
      var userClass = '';
      try {
        for (var k = 0; k < storage.results.length; k++) {
          if (storage.results[k].id == item.id) {
            userClass = 'user';
          }
        }
      } catch (err2) {}
      var name = item.playerName
        ? ((isTutor || prefix === 'session') ? item.playerName : item.playerName.substring(0, 16))
        : String(item.id || '').substring(0, 10);
      if (pendingName && String(name).trim().toLowerCase() === pendingName) {
        pendingMatched = true;
      }
      var attemptLabel = item.attempt !== undefined && item.attempt !== null ? item.attempt : '';
      var label = name + (attemptLabel !== '' ? ' (' + attemptLabel + ')' : '');
      var tr = document.createElement('tr');
      if (userClass) tr.className = userClass;
      if (item.id) {
        tr.setAttribute('data-result-id', String(item.id));
      }
      var indexed = item.id ? sessionLeaderboardById[item.id] : null;
      if (indexed && indexed.tree && canLoadSessionLeaderboardResult()) {
        tr.classList.add('is-loadable');
        tr.title = 'Click to load this tree and replay evaluation';
        tr.setAttribute('tabindex', '0');
        tr.setAttribute('role', 'button');
      }
      if (loadedSessionLeaderboardResultId && item.id && String(item.id) === String(loadedSessionLeaderboardResultId)) {
        tr.classList.add('is-loaded');
        tr.setAttribute('aria-current', 'true');
      }
      tr.innerHTML = '<td>' + escapeText(label) + '</td><td>' + escapeText(item.score) + '</td>';
      sessionBody.appendChild(tr);
    });
    if (pendingName && !pendingMatched && typeof sessionPendingTeam !== 'undefined' && sessionPendingTeam) {
      appendSessionPendingLeaderboardRow(sessionBody, sessionPendingTeam);
    }
    highlightLoadedSessionLeaderboardRow();
    return;
  }

  var rank = 0;
  var currentScore = null;
  for (var i = 0; i < rows.length; i++) {
    var userClass = '';
    if (rows[i].score != currentScore) {
      currentScore = rows[i].score;
  		rank = rank + 1;
  	}
  	try {
      for (var j = 0; j < storage.results.length; j++) {
        if (storage.results[j].id == rows[i].id) {
          userClass = 'user';
          rows[i].playerName = storage.playerName;
  			}
  		}
  	} catch (err) {}
    if (rows[i].playerName) {
      var displayName = rows[i].playerName.substring(0, 16);
      if (isTutor) {
        displayName = rows[i].playerName;
      }
      $('#' + prefix + '-leaderboard-body').append(
        '<tr class="' + userClass + '"><td>' + rank + '</td><td>' + escapeText(rows[i].attempt) + '</td><td>' + escapeText(displayName) + '</td><td>' + escapeText(rows[i].score) + '</td></tr>'
      );
	} else {
      $('#' + prefix + '-leaderboard-body').append(
        '<tr class="' + userClass + '"><td>' + rank + '</td><td>' + escapeText(rows[i].attempt) + '</td><td>' + escapeText(String(rows[i].id).substring(0, 10)) + '</td><td>' + escapeText(rows[i].score) + '</td></tr>'
      );
    }
  }
  var $table = $('#' + prefix + '-leaderboard');
  if ($.fn.dataTable && $.fn.dataTable.isDataTable($table)) {
    $table.DataTable().clear().destroy();
  }
  $table.DataTable({
    dom: '<"dt-top"f>rt<"dt-bottom"<"dt-length"l><"dt-info"i><"dt-paginate"p>>',
    retrieve: true,
    destroy: true
  });
}

function appendSessionPendingLeaderboardRow(sessionBody, pending) {
	if (!sessionBody || !pending || !pending.name) return;
	var existing = sessionBody.querySelector('[data-pending-team="1"]');
	if (existing) {
		existing.remove();
	}
	var attemptLabel = pending.attempt !== undefined && pending.attempt !== null ? pending.attempt : '';
	var label = pending.name + (attemptLabel !== '' ? ' (' + attemptLabel + ')' : '');
	var tr = document.createElement('tr');
	tr.className = 'user is-pending-score';
	tr.setAttribute('data-pending-team', '1');
	tr.innerHTML = '<td>' + escapeText(label) + '</td><td>???</td>';
	sessionBody.insertBefore(tr, sessionBody.firstChild);
}

function renderSessionLeaderboardPending() {
	var sessionBody = document.getElementById('session-leaderboard-body');
	if (!sessionBody) return;
	if (typeof sessionPendingTeam === 'undefined' || !sessionPendingTeam || !sessionPendingTeam.name) {
		var stale = sessionBody.querySelector('[data-pending-team="1"]');
		if (stale) stale.remove();
		return;
	}
	var pendingName = String(sessionPendingTeam.name).trim().toLowerCase();
	var hasReal = false;
	sessionBody.querySelectorAll('tr').forEach(function(row) {
		if (row.getAttribute('data-pending-team') === '1') return;
		var cell = row.querySelector('td');
		if (!cell) return;
		var text = cell.textContent || '';
		var nameOnly = text.replace(/\s*\(\d+\)\s*$/, '').trim().toLowerCase();
		if (nameOnly === pendingName) {
			hasReal = true;
		}
	});
	if (hasReal) {
		var old = sessionBody.querySelector('[data-pending-team="1"]');
		if (old) old.remove();
		return;
	}
	appendSessionPendingLeaderboardRow(sessionBody, sessionPendingTeam);
}

function destroyLeaderboardDataTable(prefix) {
	var $table = $('#' + prefix + '-leaderboard');
	if (!$table.length || !$.fn.dataTable || !$.fn.dataTable.isDataTable($table)) {
		return;
	}
	try {
		$table.DataTable().clear().destroy();
	} catch (err) {}
}

var sessionLeaderboardById = {};
var loadedSessionLeaderboardResultId = null;

function indexSessionLeaderboardResult(item) {
	if (!item || !item.id) return;
	var existing = sessionLeaderboardById[item.id];
	if (!existing || (item.tree && !existing.tree)) {
		sessionLeaderboardById[item.id] = item;
	}
}

function highlightLoadedSessionLeaderboardRow() {
	var body = document.getElementById('session-leaderboard-body');
	if (!body) return;
	var loadedId = loadedSessionLeaderboardResultId ? String(loadedSessionLeaderboardResultId) : '';
	body.querySelectorAll('tr[data-result-id]').forEach(function(tr) {
		var match = !!loadedId && tr.getAttribute('data-result-id') === loadedId;
		tr.classList.toggle('is-loaded', match);
		if (match) {
			tr.setAttribute('aria-current', 'true');
		} else {
			tr.removeAttribute('aria-current');
		}
	});
}

function setLoadedSessionLeaderboardResult(resultId) {
	loadedSessionLeaderboardResultId = resultId ? String(resultId) : null;
	highlightLoadedSessionLeaderboardRow();
}

function findSessionLeaderboardResult(resultId) {
	if (!resultId) return null;
	if (sessionLeaderboardById[resultId]) {
		return sessionLeaderboardById[resultId];
	}
	try {
		var store = storage;
		if ((!store || !store.results) && window.localStorage && sessionId) {
			store = JSON.parse(window.localStorage.getItem(sessionId) || '{}');
		}
		var found = null;
		((store && store.results) || []).forEach(function(item) {
			if (item && String(item.id) === String(resultId)) {
				found = item;
			}
		});
		return found;
	} catch (err) {
		return null;
	}
}

function getLocalSessionLeaderboardRows() {
	var rows = [];
	var store = storage;
	try {
		if ((!store || !store.results) && window.localStorage && sessionId) {
			store = JSON.parse(window.localStorage.getItem(sessionId) || '{}');
		}
	} catch (err) {
		store = store || {};
	}
	((store && store.results) || []).forEach(function(item) {
		if (!item) return;
		indexSessionLeaderboardResult(item);
		rows.push(item);
	});
	return rows;
}

function restoreEvaluationResultsFromLeaderboard(result) {
	var runData = (result && result.result) || {};
	results = {
		vsMachine: Object.assign({ win: 0, draw: 0, lost: 0 }, result.vsMachine || runData.vsMachine || {}),
		vsHybrid: Object.assign({ win: 0, draw: 0, lost: 0 }, result.vsHybrid || runData.vsHybrid || {})
	};
	for (var n = 1; n <= 4; n++) {
		results[n] = Object.assign({}, runData[n] || {});
	}
	if (result.score || result.score === 0) {
		results.score = result.score;
	} else if (runData.score || runData.score === 0) {
		results.score = runData.score;
	} else if (confidences && (confidences.player || confidences.player === 0) &&
		results[1] && (results[1].score || results[1].score === 0)) {
		results.score = confidences.player +
			(results[1].score || 0) + (results[2].score || 0) +
			(results[3].score || 0) + (results[4].score || 0);
	}
}

function paintLoadedEvaluationScoreTable() {
	if (typeof fillEvalTutorialConfidences === 'function') {
		fillEvalTutorialConfidences();
	} else if (confidences) {
		var userEl = document.getElementById('confidence-user');
		var machineEl = document.getElementById('confidence-stoopid-ai');
		var hybridEl = document.getElementById('confidence-hybrid');
		if (userEl && (confidences.player || confidences.player === 0)) {
			userEl.textContent = confidences.player + '%';
		}
		if (machineEl && confidences.machine) {
			machineEl.textContent = confidences.machine + '%';
		}
		if (hybridEl && confidences.hybrid) {
			hybridEl.textContent = confidences.hybrid + '%';
		}
	}
	if (typeof syncEvalRunResultsPaint === 'function') {
		syncEvalRunResultsPaint({
			userLevel: 3,
			includeMachine: true,
			includeHybrid: true,
			includeTotal: true
		});
	} else if (typeof paintRun === 'function') {
		for (var n = 1; n <= 4; n++) {
			paintRun(n);
		}
	}
	if ((results.score || results.score === 0) && typeof highlightScoreGuide === 'function') {
		highlightScoreGuide(results.score);
	}
	var lbFloat = document.querySelector('.game-session-lb-float');
	if (lbFloat) {
		lbFloat.classList.remove('is-score-guide-collapsed');
	}
	var guideToggle = document.querySelector('[data-score-guide-toggle]');
	if (guideToggle) {
		guideToggle.setAttribute('aria-expanded', 'true');
		guideToggle.title = 'Hide score guide';
	}
}

function applyLoadedEvaluationResult(result) {
	if (!result || !result.tree) {
		if (typeof gameAlert === 'function') {
			gameAlert('That leaderboard entry does not include a tree to load.');
		} else {
			alert('That leaderboard entry does not include a tree to load.');
		}
		return false;
	}
	if (window.gameTree && typeof window.gameTree.fromGameTree === 'function') {
		window.gameTree.fromGameTree({
			factors: result.tree.factors || {},
			boundaries: result.tree.boundaries || {},
			predictions: result.tree.predictions || {}
		});
	}
	predictions = Object.assign({}, result.tree.predictions || {});
	if (result.confidences) {
		confidences = Object.assign({}, confidences || {}, result.confidences);
	}
	restoreEvaluationResultsFromLeaderboard(result);
	if (typeof saveData === 'function') {
		saveData();
	}
	leaderboardReplayOnly = true;
	replayOnly = true;
	try {
		if (typeof storage !== 'object' || !storage) storage = {};
		if (window.localStorage && sessionId && window.localStorage.getItem(sessionId)) {
			storage = JSON.parse(window.localStorage.getItem(sessionId) || '{}');
		}
		storage.leaderboardReplayOnly = true;
		window.localStorage.setItem(sessionId, JSON.stringify(storage));
	} catch (err) {}
	if (typeof snapshotEvaluatedTree === 'function') {
		snapshotEvaluatedTree();
	}
	if (typeof clearSessionPendingTeam === 'function') {
		clearSessionPendingTeam();
	}
	if (typeof setPlayMode === 'function') {
		setPlayMode('evaluation', { force: true });
	}
	if (typeof setEvalFlowChrome === 'function') {
		setEvalFlowChrome('done');
	}
	paintLoadedEvaluationScoreTable();
	if (typeof setEvaluationStatusMessage === 'function') {
		if (results.score || results.score === 0) {
			setEvaluationStatusMessage('Your score: <strong>' + results.score + '</strong>');
		} else {
			setEvaluationStatusMessage('');
		}
	}
	if (typeof updateEvalActionButtons === 'function') {
		updateEvalActionButtons();
	}
	if (result.id) {
		setLoadedSessionLeaderboardResult(result.id);
	}
	return true;
}

function canLoadSessionLeaderboardResult() {
	if (typeof isTutor !== 'undefined' && isTutor) {
		return true;
	}
	return !!(document.body && document.body.classList.contains('is-tutor'));
}

function loadSessionLeaderboardResult(resultId) {
	if (!canLoadSessionLeaderboardResult()) {
		return;
	}
	var result = findSessionLeaderboardResult(resultId);
	if (!result) {
		if (typeof gameAlert === 'function') {
			gameAlert('Could not find that leaderboard entry.');
		} else {
			alert('Could not find that leaderboard entry.');
		}
		return;
	}
	if (!result.tree) {
		if (typeof gameAlert === 'function') {
			gameAlert('That leaderboard entry does not include a saved tree.');
		} else {
			alert('That leaderboard entry does not include a saved tree.');
		}
		return;
	}
	var label = result.playerName || 'this team';
	var message = 'Load the tree from "' + label + '"?\n\n' +
		'This replaces your current tree. You will only be able to replay evaluation for this tree — you cannot submit a new score from a leaderboard load.';
	var proceed = function(ok) {
		if (!ok) {
			return;
		}
		applyLoadedEvaluationResult(result);
	};
	if (typeof gameConfirm === 'function') {
		gameConfirm(message, {
			title: 'Load leaderboard tree',
			confirmLabel: 'Load tree',
			cancelLabel: 'Cancel'
		}).then(proceed);
		return;
	}
	proceed(window.confirm(message));
}

function canStartFreshGroupSubmission() {
	if (typeof canLoadSessionLeaderboardResult === 'function') {
		if (!canLoadSessionLeaderboardResult()) {
			return false;
		}
	} else if (!(typeof isTutor !== 'undefined' && isTutor) &&
		!(document.body && document.body.classList.contains('is-tutor'))) {
		return false;
	}
	if (!sessionId || sessionId === 'selfpaced') {
		return false;
	}
	if (!leaderboardId) {
		return false;
	}
	return true;
}

function wipeSessionLocalPlayState() {
	var empty = {
		results: [],
		attempt: 0,
		factors: {},
		boundaries: {},
		predictions: {}
	};
	storage = empty;
	try {
		if (window.localStorage && sessionId) {
			window.localStorage.setItem(sessionId, JSON.stringify(empty));
		}
	} catch (err) {}
	try {
		window.sessionStorage.removeItem('entrySheet:' + sessionId);
	} catch (err2) {}
}

function startFreshGroupSubmission() {
	if (!canStartFreshGroupSubmission()) {
		return;
	}
	var message = 'Start a new group submission?\n\n' +
		'This clears the current tree, team name, and evaluation scores so you can enter a group’s tree, check training %, and evaluate on their behalf.';
	var proceed = function(ok) {
		if (!ok) {
			return;
		}
		wipeSessionLocalPlayState();
		var url = gameApiUrl(
			'newGroupEntry',
			'/game/' + encodeURIComponent(String(sessionId)) + '?entry=1&resetEval=1'
		);
		window.location.assign(url);
	};
	if (typeof gameConfirm === 'function') {
		gameConfirm(message, {
			title: 'New group submission',
			confirmLabel: 'Start fresh',
			cancelLabel: 'Cancel'
		}).then(proceed);
		return;
	}
	proceed(window.confirm(message));
}

window.startFreshGroupSubmission = startFreshGroupSubmission;
window.canStartFreshGroupSubmission = canStartFreshGroupSubmission;

function clearEvaluationProgress() {
	try {
		if (window.localStorage && sessionId && window.localStorage.getItem(sessionId)) {
			storage = JSON.parse(window.localStorage.getItem(sessionId) || '{}');
		} else {
			storage = storage || {};
		}
	} catch (err) {
		storage = storage || {};
	}
	storage.results = [];
	storage.attempt = 0;
	delete storage.lastEvaluatedTreeFingerprint;
	delete storage.leaderboardReplayOnly;
	try {
		window.localStorage.setItem(sessionId, JSON.stringify(storage));
	} catch (err) {}

	attempt = 0;
	if (typeof lastEvaluatedTreeFingerprint !== 'undefined') {
		lastEvaluatedTreeFingerprint = '';
	}
	leaderboardReplayOnly = false;
	replayOnly = false;
	sessionLeaderboardById = {};
	loadedSessionLeaderboardResultId = null;
	if (typeof sessionPendingTeam !== 'undefined') {
		sessionPendingTeam = null;
	}
	results = {
		vsMachine: { win: 0, draw: 0, lost: 0 },
		vsHybrid: { win: 0, draw: 0, lost: 0 }
	};
	for (var n = 1; n <= 4; n++) {
		['user', 'stoopid-ai', 'hybrid', 'score'].forEach(function(kind) {
			var el = document.getElementById('result' + n + '-' + kind);
			if (el) el.innerHTML = '';
		});
	}
	['confidence-user', 'confidence-stoopid-ai', 'confidence-hybrid'].forEach(function(id) {
		var el = document.getElementById(id);
		if (el) el.textContent = '';
	});
	if (typeof setEvaluationStatusMessage === 'function') {
		setEvaluationStatusMessage('');
	}
	if (typeof highlightScoreGuide === 'function') {
		var guide = document.getElementById('game-score-guide');
		if (guide) {
			guide.querySelectorAll('.is-active').forEach(function(item) {
				item.classList.remove('is-active');
			});
		}
	}
	if (typeof evalFlowPhase !== 'undefined') {
		evalFlowPhase = 'idle';
	}
	if (typeof renderSessionLeaderboardFromLocal === 'function') {
		renderSessionLeaderboardFromLocal();
	}
	if (typeof currentPlayMode !== 'undefined' && currentPlayMode === 'evaluation' && typeof beginEvaluationFlow === 'function') {
		beginEvaluationFlow();
	}
	if (typeof updateEvalActionButtons === 'function') {
		updateEvalActionButtons();
	}
	return true;
}

function mergeSessionLeaderboardRows(serverRows, localRows) {
	var merged = [];
	var seen = {};
	(serverRows || []).forEach(function(item) {
		if (!item) return;
		var key = String(item.id || '') + '::' + String(item.playerName || '') + '::' + String(item.attempt || '');
		seen[key] = true;
		merged.push(item);
	});
	(localRows || []).forEach(function(item) {
		if (!item) return;
		var key = String(item.id || '') + '::' + String(item.playerName || '') + '::' + String(item.attempt || '');
		if (seen[key]) return;
		// Prefer matching by name+attempt when server assigned a different id shape.
		var nameAttempt = String(item.playerName || '').trim().toLowerCase() + '::' + String(item.attempt || '');
		var already = merged.some(function(row) {
			return String(row.playerName || '').trim().toLowerCase() + '::' + String(row.attempt || '') === nameAttempt;
		});
		if (!already) {
			merged.push(item);
		}
	});
	return merged;
}

function renderSessionLeaderboardFromLocal() {
	renderLeaderboard(getLocalSessionLeaderboardRows(), 'session');
	renderSessionLeaderboardPending();
}

function setSessionLeaderboardName(name) {
	var el = document.querySelector('[data-session-name]');
	var label = name ? String(name).trim() : '';
	if (typeof sessionName !== 'undefined') {
		sessionName = label;
	}
	if (!el) {
		return;
	}
	var show = !!label && (
		(typeof canLoadSessionLeaderboardResult === 'function' && canLoadSessionLeaderboardResult()) ||
		(typeof isTutor !== 'undefined' && isTutor) ||
		(document.body && document.body.classList.contains('is-tutor'))
	);
	el.textContent = label;
	el.classList.toggle('hidden', !show);
}

function gameApiUrl(key, fallback) {
	var api = (typeof window !== 'undefined' && window.GAME_API) ? window.GAME_API : {};
	if (api && api[key]) {
		return api[key];
	}
	return fallback || '';
}

function fillSessionLeaderboardName() {
	var existing = (typeof sessionName !== 'undefined' && sessionName) ? String(sessionName).trim() : '';
	if (existing) {
		setSessionLeaderboardName(existing);
		return;
	}
	var el = document.querySelector('[data-session-name]');
	if (el && el.textContent && el.textContent.trim()) {
		setSessionLeaderboardName(el.textContent.trim());
		return;
	}
	var isTeacherView = (typeof canLoadSessionLeaderboardResult === 'function' && canLoadSessionLeaderboardResult()) ||
		(typeof isTutor !== 'undefined' && isTutor) ||
		(document.body && document.body.classList.contains('is-tutor'));
	if (!isTeacherView || !leaderboardId || !sessionId || sessionId === 'selfpaced') {
		return;
	}
	var metaUrl = gameApiUrl('sessionMeta', '/tenants/' + leaderboardId + '/sessions/' + sessionId);
	if (!metaUrl) {
		return;
	}
	$.getJSON(metaUrl)
		.done(function(data) {
			if (data && data.name) {
				setSessionLeaderboardName(data.name);
			}
		});
}

function loadLeaderboards() {
	// Always paint local session scores first (works for students; teacher APIs are auth-gated).
	renderSessionLeaderboardFromLocal();
	fillSessionLeaderboardName();
	if (!leaderboardId) {
		return;
	}
	destroyLeaderboardDataTable('organisation');
	destroyLeaderboardDataTable('public');
	$('#organisation-leaderboard-body').html('');
	$('#public-leaderboard-body').html('');
	var sessionResultsUrl = gameApiUrl(
		'sessionResults',
		'/tenants/' + leaderboardId + '/sessions/' + sessionId + '/results'
	);
	var organisationResultsUrl = gameApiUrl(
		'organisationResults',
		'/tenants/' + leaderboardId + '/results'
	);
	var publicResultsUrl = gameApiUrl(
		'publicResults',
		'/public/results?tenantId=' + encodeURIComponent(leaderboardId)
	);
	if (sessionResultsUrl) {
		$.getJSON(sessionResultsUrl)
			.done(function(data) {
				renderLeaderboard(mergeSessionLeaderboardRows(data, getLocalSessionLeaderboardRows()), 'session');
				renderSessionLeaderboardPending();
			})
			.fail(function() {
				renderSessionLeaderboardFromLocal();
			});
	}
	if (organisationResultsUrl) {
		$.getJSON(organisationResultsUrl, function(data) {
			renderLeaderboard(data, 'organisation');
		});
	}
	if (publicResultsUrl) {
		$.getJSON(publicResultsUrl, function(data) {
			renderLeaderboard(data, 'public');
		});
	}
}

function toggleContent(button) {
    var content = button.nextElementSibling;
    if (content.style.display === 'none' || content.style.display === '') {
        content.style.display = 'block';
        button.textContent = '-';
    } else {
        content.style.display = 'none';
        button.textContent = '+';
    }
}

function sheetFeatureOptions() {
    var html = '<option value="">Choose a feature</option>';
    (window.GAME_FEATURES || []).forEach(function(feature) {
        html += '<option value="' + feature.column + '">' + feature.label + '</option>';
    });
    return html;
}

function renderRecordingSheet() {
    var sheet = document.getElementById('recording-sheet');
    if (!sheet) {
        return;
    }
    sheet.classList.remove('hidden');
    var team = document.getElementById('sheet-team');
    if (team && presetTeam) {
        team.value = presetTeam;
        player_name = presetTeam;
    }
    document.getElementById('sheet-rows').innerHTML = sheetRow('');
    hydrateRecordingSheetFromStorage();
}

function hydrateRecordingSheetFromStorage() {
    if (typeof sessionId === 'undefined' || !sessionId) {
        return;
    }
    var raw = sessionStorage.getItem('entrySheet:' + sessionId);
    if (!raw) {
        return;
    }
    var payload;
    try {
        payload = JSON.parse(raw);
    } catch (error) {
        return;
    }
    sessionStorage.removeItem('entrySheet:' + sessionId);
    if (payload.team) {
        var team = document.getElementById('sheet-team');
        if (team) {
            team.value = payload.team;
        }
        player_name = payload.team;
        $('#playerWelcome').text('Welcome ' + player_name);
        $('#playerWelcome').css('display', 'inline');
    }
    if (payload.writtenConfidence !== undefined && payload.writtenConfidence !== null && payload.writtenConfidence !== '') {
        var confidence = document.getElementById('written-confidence');
        if (confidence) {
            confidence.value = payload.writtenConfidence;
        }
    }
    (payload.rows || []).forEach(function(row) {
        ensureSheetRow(row.position || '');
        var el = document.querySelector('.sheet-row[data-pos="' + (row.position || '') + '"]');
        if (!el) {
            return;
        }
        el.querySelector('.sheet-feature').value = row.feature || '';
        el.querySelector('.sheet-threshold').value = row.threshold || '';
        el.querySelector('.sheet-left').value = row.left || '';
        el.querySelector('.sheet-right').value = row.right || '';
        if (row.left === 'split') {
            ensureSheetRow((row.position || '') + 'l');
        }
        if (row.right === 'split') {
            ensureSheetRow((row.position || '') + 'r');
        }
    });
    if (typeof applyRecordingSheet === 'function') {
        applyRecordingSheet();
    }
}

function sheetRow(position) {
    var title = position === '' ? 'Top split' : 'Next split (' + position + ')';
    var allowSplit = position.length < 2;
    var split = allowSplit ? '<option value="split">Split again</option>' : '';
    return '<fieldset class="sheet-row" data-pos="' + position + '"><legend>' + title + '</legend>' +
        '<label>Split feature <select class="sheet-feature">' + sheetFeatureOptions() + '</select></label> ' +
        '<label>Threshold <input class="sheet-threshold" type="number" step="any"></label> ' +
        '<label>Left prediction <select class="sheet-left"><option value="">Choose</option><option>New York</option><option>San Francisco</option>' + split + '</select></label> ' +
        '<label>Right prediction <select class="sheet-right"><option value="">Choose</option><option>New York</option><option>San Francisco</option>' + split + '</select></label>' +
        '</fieldset>';
}

function ensureSheetRow(position) {
    if (document.querySelector('.sheet-row[data-pos="' + position + '"]')) {
        return;
    }
    document.getElementById('sheet-rows').insertAdjacentHTML('beforeend', sheetRow(position));
}

function applyRecordingSheet() {
    var team = document.getElementById('sheet-team');
    if (team && team.value.trim()) {
        var checked = typeof validatePlayerName === 'function'
            ? validatePlayerName(team.value)
            : { ok: true, name: team.value.trim() };
        if (!checked.ok) {
            alert(checked.error || 'Invalid team name');
            team.focus();
            return;
        }
        player_name = checked.name;
        team.value = checked.name;
        $('#playerWelcome').text('Welcome ' + player_name);
        $('#playerWelcome').css('display', 'inline');
    }
    document.querySelectorAll('.sheet-row').forEach(function(row) {
        var position = row.getAttribute('data-pos');
        var feature = row.querySelector('.sheet-feature').value;
        var threshold = row.querySelector('.sheet-threshold').value;
        $('#factor_' + position).val(feature);
        $('#condition_' + position + 'a').val(threshold);
        $('#condition_' + position + 'b').val(threshold);
        applySheetSide(position, 'l', row.querySelector('.sheet-left').value);
        applySheetSide(position, 'r', row.querySelector('.sheet-right').value);
    });
    if (typeof onchange === 'function') {
        onchange();
    }
    assignBoxes(cards.trainingSet);
    getPredictions(cards.trainingSet, true);
}

function applySheetSide(position, side, value) {
    var child = position + side;
    if (value === 'split') {
        addBranch('decision_' + child);
        ensureSheetRow(child);
        return;
    }
    var deeper = document.querySelector('.sheet-row[data-pos="' + child + '"]');
    if (deeper) {
        deeper.remove();
    }
    var factor = document.getElementById('factor_' + child);
    if (factor) {
        factor.value = '';
    }
    if (!predictions[child]) {
        predictions[child] = { 'New York': 0, 'San Francisco': 0 };
    }
    predictions[child].prediction = value || '?';
    setElementToOption('prediction_box_' + child, value || '?');
}