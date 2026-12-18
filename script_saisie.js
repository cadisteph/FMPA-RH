let tableauAgentsRH = [];
let catalogueInitial = [];
let historiqueSaisiesFMPA = [];
let cumulHeuresParAgent = {};
let agentsSelectionnes = new Set();

let classeurXLSX = null;
let fichierHandleXLSX = null;
let nomFichierXLSX = "FMPA-RH.xlsx";

const HEADERS_HISTORIQUE = [
    "Matricule",
    "Date",
    "HeureDebut",
    "HeureFin",
    "Formation",
    "Formateur",
    "Commentaires",
    "DateSaisie"
];

// --- GESTION DU MAPPING & CONSTANTES ADMIN ---
let indexEnEdition = null;
let estAdminDeverrouille = false;
let ongletsMasques = true;

// Empreinte SHA-256 par défaut si absente d'Excel ("1234")
const HASH_DEFAUT_SECOURS = "03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4";

document.addEventListener("DOMContentLoaded", () => {
    const dateInput = document.getElementById("saisie-date");
    if (dateInput) dateInput.valueAsDate = new Date();

    afficherMessageAccueil();

    // Correction des IDs d'écouteurs d'événements pour les modales
    document.getElementById('filter-module-equipe')?.addEventListener('input', genererFicheEquipe);
    document.getElementById('filter-module-agent')?.addEventListener('input', genererFicheAgent);
    document.getElementById('filter-recherche')?.addEventListener('input', genererFicheEquipe);

    document.getElementById("btn-open-xlsx")?.addEventListener("click", ouvrirFichierXLSX);
    document.getElementById("file-input-xlsx")?.addEventListener("change", importerXLSXFallback);

    document.getElementById("filter-equipe")?.addEventListener("change", filtrerEtAfficherTableau);
    document.getElementById("filter-statut")?.addEventListener("change", filtrerEtAfficherTableau);
    document.getElementById("filter-search")?.addEventListener("input", filtrerEtAfficherTableau);
    document.getElementById("btn-reset-filters")?.addEventListener("click", reinitialiserFiltres);

    const hDebut = document.getElementById("saisie-heure-debut");
    const hFin = document.getElementById("saisie-heure-fin");

    if (hDebut && hFin) {
        hDebut.addEventListener("input", calculerDuree);
        hFin.addEventListener("input", calculerDuree);
    }

    document.getElementById("saisie-activite")?.addEventListener("change", majListeThemes);
    document.getElementById("select-all")?.addEventListener("change", basculerToutSelectionner);
    document.getElementById("form-saisie-groupee")?.addEventListener("submit", validerSaisieGroupee);

    document.getElementById("hist-code-admin")?.addEventListener("input", verifierCodeAdmin);
    document.getElementById("hist-ref-wact")?.addEventListener("change", enregistrerChangementDateWact);

    calculerDuree();
});

function afficherMessageAccueil() {
    const tbody = document.getElementById("tbody-agents");
    if (!tbody) return;
    tbody.innerHTML = `
        <tr>
            <td colspan="8" style="text-align:left; padding:40px; color:#64748b; display: none">
                <div style="font-size:1.1rem; color: #bd1e1e; margin-bottom:8px;"><strong>Aucun fichier Excel chargé</strong></div>
                Cliquez sur <strong>📂 Ouvrir FMPA-RH.xlsx</strong>.
            </td>
        </tr>
    `;
}

async function ouvrirFichierXLSX() {
    try {
        if (!window.XLSX) {
            alert("La bibliothèque SheetJS n'est pas disponible.");
            return;
        }

        if ("showOpenFilePicker" in window) {
            const [handle] = await window.showOpenFilePicker({
                multiple: false,
                types: [{
                    description: "Classeur Excel FMPA-RH",
                    accept: {
                        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
                        "application/vnd.ms-excel": [".xls"]
                    }
                }]
            });
            fichierHandleXLSX = handle;
            const file = await handle.getFile();
            nomFichierXLSX = file.name;
            await chargerClasseur(file);
        } else {
            document.getElementById("file-input-xlsx")?.click();
        }
    } catch (err) {
        if (err?.name !== "AbortError") {
            console.error(err);
            afficherStatut(`🔴 Erreur : ${err.message}`, true);
        }
    }
}

async function importerXLSXFallback(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    fichierHandleXLSX = null;
    nomFichierXLSX = file.name;
    try {
        await chargerClasseur(file);
    } catch (err) {
        console.error(err);
        afficherStatut(`🔴 Erreur : ${err.message}`, true);
    } finally {
        e.target.value = "";
    }
}

async function chargerClasseur(file) {
    const buffer = await file.arrayBuffer();
    classeurXLSX = XLSX.read(buffer, { type: "array", cellDates: true });

    verifierOngletsObligatoires(classeurXLSX);

    tableauAgentsRH = convertirBaseAgents(classeurXLSX.Sheets.baseAgents);
    catalogueInitial = convertirCatalogue(classeurXLSX.Sheets.catalogue);
    historiqueSaisiesFMPA = convertirHistorique(classeurXLSX.Sheets.historiqueSuivi);

    // LECTURE DE LA DATE RÉF W@CT DEPUIS L'ONGLET PARAMETRES
    if (classeurXLSX.Sheets["Parametres"]) {
        const sheetParam = classeurXLSX.Sheets["Parametres"];
        let valWact = null;

        if (sheetParam["B1"] && sheetParam["B1"].v !== undefined) {
            valWact = sheetParam["B1"].v;
        } else {
            const dataParam = XLSX.utils.sheet_to_json(sheetParam, { header: 1 });
            if (dataParam && dataParam[0] && dataParam[0][1] !== undefined) {
                valWact = dataParam[0][1];
            }
        }

        if (valWact) {
            const inputWact = document.getElementById("hist-ref-wact");
            if (inputWact) {
                const dateStr = valWact instanceof Date 
                    ? valWact.toISOString().slice(0, 10) 
                    : normaliserDate(valWact);
                inputWact.value = dateStr;
            }
        }
    }

    reconstruireCumulsDepuisHistorique();
    agentsSelectionnes.clear();

    alimenterSelectFiltres();
    initialiserFiltresEtListes();
    filtrerEtAfficherTableau();

    const btnOpen = document.getElementById("btn-open-xlsx");
    if (btnOpen) {
        btnOpen.classList.remove("btn-clignotant");
        btnOpen.classList.add("btn-connecte");
        btnOpen.innerHTML = "🌐 Réseau connecté";
    }

    afficherStatut(
        `⚡️${nomFichierXLSX} chargé — ` +
        `${tableauAgentsRH.length} agent(s), ` +
        `${catalogueInitial.length} formation(s), ` +
        `${historiqueSaisiesFMPA.length} ligne(s) d'historique`
    );
}

function verifierOngletsObligatoires(wb) {
    const requis = ["baseAgents", "catalogue", "historiqueSuivi"];
    const manquants = requis.filter(nom => !wb.Sheets[nom]);
    if (manquants.length) throw new Error(`Onglet(s) manquant(s) : ${manquants.join(", ")}`);
}

function feuilleVersObjets(ws) {
    if (!ws) return [];
    return XLSX.utils.sheet_to_json(ws, { defval: "", raw: true });
}

function convertirBaseAgents(ws) {
    return feuilleVersObjets(ws)
        .filter(l => String(l.Matricule ?? "").trim() !== "")
        .filter(l => String(l.Statut ?? "").trim().toUpperCase() !== "PATS")
        .map((l, index) => {
            const matricule = String(l.Matricule).trim();
            return {
                id: matricule || `AG-${index + 1}`,
                matricule,
                sexe: valeurTexte(l.Sexe),
                nom: valeurTexte(l.Nom).toUpperCase(),
                prenom: valeurTexte(l.Prenom),
                equipe: valeurTexte(l.Equipe) || "Non affecté",
                statut: valeurTexte(l.Statut),
                grade: valeurTexte(l.Grade),
                fonction: valeurTexte(l.Fonction),
                specialites: convertirListe(l.Specialites),
                competences: convertirListe(l.Competences),
                engagement: valeurTexte(l.Engagement),
                regime: valeurTexte(l.Regime)
            };
        });
}

function convertirCatalogue(ws) {
    return feuilleVersObjets(ws)
        .filter(l => String(l.id ?? "").trim() !== "")
        .map(l => {
            const modulations = parserModulations(l.modulations);
            return {
                id: valeurTexte(l.id),
                type: valeurTexte(l.type),
                fmpa: valeurTexte(l.fmpa),
                activite: valeurTexte(l.activite),
                libelle: valeurTexte(l.libelle),
                quota: Number(l.quota) || 0,
                sequence: valeurTexte(l.sequence),
                modulations,
                profils: extraireProfilsDesModulations(modulations),
                dispenses: extraireDispensesDesModulations(modulations)
            };
        });
}

function parserModulations(valeur) {
    if (!valeur) return [];
    if (Array.isArray(valeur)) return valeur;
    if (typeof valeur === "object") return [valeur];

    const texte = String(valeur).trim();
    if (!texte) return [];

    if (texte.startsWith("[") || texte.startsWith("{")) {
        try {
            const parsed = JSON.parse(texte);
            return Array.isArray(parsed) ? parsed : [parsed];
        } catch (_) {}
    }

    const result = [];
    const elements = texte.split(/[,;\n]/);

    elements.forEach(elt => {
        const partie = elt.trim();
        if (!partie) return;

        if (partie.includes(":")) {
            const [profil, rawQuota] = partie.split(":").map(s => s.trim());
            const quotaNum = Number(rawQuota);
            result.push({
                profil: profil.toUpperCase(),
                quota: isNaN(quotaNum) ? 0 : quotaNum,
                dispense: quotaNum === 0
            });
        } else {
            result.push({
                profil: partie.toUpperCase(),
                quota: 0,
                dispense: true
            });
        }
    });

    return result;
}

function extraireProfilsDesModulations(modulations) {
    return modulations.filter(m => m && m.profil).map(m => String(m.profil).trim()).filter(Boolean);
}

function extraireDispensesDesModulations(modulations) {
    return modulations.filter(m => m && (m.dispense === true || m.type === "dispense" || m.quota === 0)).map(m => String(m.profil || m.valeur || "").trim()).filter(Boolean);
}

function convertirHistorique(ws) {
    return feuilleVersObjets(ws)
        .filter(l => String(l.Matricule ?? "").trim() !== "")
        .map(l => ({
            matricule: valeurTexte(l.Matricule),
            date: normaliserDate(l.Date),
            heureDebut: normaliserHeure(l.HeureDebut),
            heureFin: normaliserHeure(l.HeureFin),
            formation: valeurTexte(l.Formation),
            formateur: valeurTexte(l.Formateur),
            commentaires: valeurTexte(l.Commentaires),
            dateSaisie: normaliserDateHeure(l.DateSaisie)
        }));
}

function valeurTexte(v) { return (v === null || v === undefined) ? "" : String(v).trim(); }

function convertirListe(valeur) {
    if (Array.isArray(valeur)) return valeur.map(v => String(v).trim()).filter(Boolean);
    return valeurTexte(valeur).split(/[,/;]/).map(v => v.trim()).filter(Boolean);
}

function normaliserDate(valeur) {
    if (valeur instanceof Date && !isNaN(valeur)) return valeur.toISOString().slice(0, 10);
    if (typeof valeur === "number") {
        const d = XLSX.SSF.parse_date_code(valeur);
        if (d) return `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`;
    }
    const txt = valeurTexte(valeur);
    if (!txt) return "";
    const iso = txt.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return iso[0];
    const fr = txt.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (fr) return `${fr[3]}-${fr[2]}-${fr[1]}`;
    return txt;
}

function normaliserHeure(valeur) {
    if (valeur instanceof Date && !isNaN(valeur)) {
        return `${String(valeur.getHours()).padStart(2, "0")}:${String(valeur.getMinutes()).padStart(2, "0")}`;
    }
    if (typeof valeur === "number") {
        const total = Math.round(valeur * 24 * 60);
        return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
    }
    return valeurTexte(valeur);
}

function normaliserDateHeure(valeur) {
    if (valeur instanceof Date && !isNaN(valeur)) {
        const pad = n => String(n).padStart(2, "0");
        return `${valeur.getFullYear()}-${pad(valeur.getMonth() + 1)}-${pad(valeur.getDate())} ${pad(valeur.getHours())}:${pad(valeur.getMinutes())}:${pad(valeur.getSeconds())}`;
    }
    return valeurTexte(valeur);
}

function alimenterSelectFiltres() {
    const selEq = document.getElementById("filter-equipe");
    if (selEq) {
        selEq.innerHTML = '<option value="">Toutes</option>';
        [...new Set(tableauAgentsRH.map(a => a.equipe).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"fr")).forEach(eq => {
            const opt = document.createElement("option");
            opt.value = opt.textContent = eq;
            selEq.appendChild(opt);
        });
    }

    const selSt = document.getElementById("filter-statut");
    if (selSt) {
        selSt.innerHTML = '<option value="">Tous</option>';
        [...new Set(tableauAgentsRH.map(a => a.statut).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"fr")).forEach(st => {
            const opt = document.createElement("option");
            opt.value = opt.textContent = st;
            selSt.appendChild(opt);
        });
    }
}

function initialiserFiltresEtListes() {
    const selectAct = document.getElementById("saisie-activite");
    if (selectAct) {
        selectAct.innerHTML = '<option value="">-- Choisir un domaine --</option>';
        [...new Set(catalogueInitial.map(item => item.activite).filter(Boolean))]
            .sort((a, b) => a.localeCompare(b, "fr"))
            .forEach(act => {
                const opt = document.createElement("option");
                opt.value = opt.textContent = act;
                selectAct.appendChild(opt);
            });
        selectAct.disabled = catalogueInitial.length === 0;
    }

    const datalist = document.getElementById("liste-formateurs");
    if (datalist) {
        datalist.innerHTML = "";
        tableauAgentsRH.forEach(agent => {
            const opt = document.createElement("option");
            const gradeStr = agent.grade ? `${agent.grade} ` : "";
            opt.value = `${gradeStr}${agent.nom} ${agent.prenom}`.trim();
            datalist.appendChild(opt);
        });
    }
}

function majListeThemes() {
    const activite = document.getElementById("saisie-activite").value;
    const selectTheme = document.getElementById("saisie-theme");
    selectTheme.innerHTML = '<option value="">-- Choisir une formation --</option>';

    if (!activite) {
        selectTheme.disabled = true;
        return;
    }

    const formations = catalogueInitial.filter(f => f.activite === activite).sort((a,b)=>a.libelle.localeCompare(b.libelle,"fr"));
    formations.forEach(f => {
        const opt = document.createElement("option");
        opt.value = f.id;
        const detailSeq = f.sequence ? ` - ${f.sequence}` : "";
        opt.textContent = `${f.libelle}${detailSeq}`;
        selectTheme.appendChild(opt);
    });
    selectTheme.disabled = formations.length === 0;
}

function calculerDuree() {
    const debut = document.getElementById("saisie-heure-debut")?.value;
    const fin = document.getElementById("saisie-heure-fin")?.value;
    const display = document.getElementById("duree-calculee");

    if (!debut || !fin) {
        if (display) display.textContent = "0.0 h";
        return 0;
    }

    const [hD, mD] = debut.split(":").map(Number);
    const [hF, mF] = fin.split(":").map(Number);

    let minutesTotal = (hF * 60 + mF) - (hD * 60 + mD);
    if (minutesTotal < 0) minutesTotal += 24 * 60;

    const heures = (minutesTotal / 60).toFixed(1);
    if (display) display.textContent = `${heures} h`;
    return parseFloat(heures);
}

function calculerDureeEntreHeures(debut, fin) {
    if (!debut || !fin) return 0;
    const d = String(debut).split(":").map(Number);
    const f = String(fin).split(":").map(Number);
    if (d.length < 2 || f.length < 2 || d.some(Number.isNaN) || f.some(Number.isNaN)) return 0;
    let min = (f[0] * 60 + f[1]) - (d[0] * 60 + d[1]);
    if (min < 0) min += 24 * 60;
    return Math.round((min / 60) * 10) / 10;
}

function verifierChevauchementHoraire(matricule, dateSaisie, heureDebutSaisie, heureFinSaisie) {
    const convertMin = (hStr) => {
        const [h, m] = hStr.split(":").map(Number);
        return h * 60 + m;
    };

    const debutSaisie = convertMin(heureDebutSaisie);
    let finSaisie = convertMin(heureFinSaisie);
    if (finSaisie <= debutSaisie) finSaisie += 24 * 60;

    return historiqueSaisiesFMPA.find(row => {
        if (row.matricule !== matricule || row.date !== dateSaisie) return false;

        const debutExist = convertMin(row.heureDebut);
        let finExist = convertMin(row.heureFin);
        if (finExist <= debutExist) finExist += 24 * 60;

        return (debutSaisie < finExist) && (finSaisie > debutExist);
    });
}

function filtrerEtAfficherTableau() {
    const eqFiltre = document.getElementById("filter-equipe")?.value || "";
    const stFiltre = document.getElementById("filter-statut")?.value || "";
    const recherche = document.getElementById("filter-search")?.value.toLowerCase().trim() || "";

    const agentsFiltres = tableauAgentsRH.filter(agent => {
        const matchEquipe = !eqFiltre || agent.equipe === eqFiltre;
        const matchStatut = !stFiltre || agent.statut === stFiltre;
        const terme = `${agent.nom} ${agent.prenom} ${agent.matricule} ${agent.grade} ${agent.fonction}`.toLowerCase();
        const matchRecherche = !recherche || terme.includes(recherche);
        return matchEquipe && matchStatut && matchRecherche;
    });

    agentsFiltres.sort((a,b) => a.nom.localeCompare(b.nom, "fr", { sensitivity: "base" }));
    afficherTableauAgents(agentsFiltres);
}

function reinitialiserFiltres() {
    if (document.getElementById("filter-equipe")) document.getElementById("filter-equipe").value = "";
    if (document.getElementById("filter-statut")) document.getElementById("filter-statut").value = "";
    if (document.getElementById("filter-search")) document.getElementById("filter-search").value = "";
    filtrerEtAfficherTableau();
}

function afficherTableauAgents(listeAgents) {
    const tbody = document.getElementById("tbody-agents");
    if (!tbody) return;
    tbody.innerHTML = "";

    if (listeAgents.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" class="empty-msg">Aucun agent à afficher.</td></tr>';
        const countBadge = document.getElementById("count-badge");
        if (countBadge) countBadge.textContent = `0 / ${tableauAgentsRH.length} agent(s)`;
        majStatutSelection();
        return;
    }

    listeAgents.forEach(agent => {
        const idAgent = agent.id;
        const isChecked = agentsSelectionnes.has(idAgent) ? "checked" : "";
        
        const resSocle = genererAvancementSocle(agent);
        const resSpec = genererAvancementSpecialites(agent);

        const tr = document.createElement("tr");
        if (isChecked) tr.classList.add("selected-row");

        const gradeStr = agent.grade ? `${agent.grade} ` : "";
        const fonctionStr = agent.fonction ? ` (${agent.fonction})` : "";
        const agentLibelle = `${gradeStr}<strong>${escapeHtml(agent.nom)}</strong> ${escapeHtml(agent.prenom)}${escapeHtml(fonctionStr)}`;

        tr.innerHTML = `
            <td class="sticky-col col-chk">
                <input type="checkbox" class="chk-agent" value="${escapeHtml(idAgent)}" ${isChecked} onchange="toggleAgent('${escapeJs(idAgent)}')">
            </td>
            <td class="sticky-col col-agent">${agentLibelle}</td>
            <td class="sticky-col col-equipe">${escapeHtml(agent.equipe)}</td>
            <td><span class="badge-tag badge-statut">${escapeHtml(agent.statut || "-")}</span></td>
            <td class="col-avancement">${resSocle.html}</td>
            <td class="col-avancement">${resSpec.html}</td>
            <td class="col-total" style="color:#1e40af;">${resSocle.libelleTotal}</td>
            <td class="col-total" style="color:#0f172a;">${resSpec.libelleTotal}</td>
        `;
        tbody.appendChild(tr);
    });

    const countBadge = document.getElementById("count-badge");
    if (countBadge) countBadge.textContent = `${listeAgents.length} / ${tableauAgentsRH.length} agent(s)`;
    majStatutSelection();
}

function genererAvancementSocle(agent) {
    const idAgent = agent.id;
    const heuresAgent = cumulHeuresParAgent[idAgent] || {};
    const socleFormations = catalogueInitial.filter(f => String(f.type).toUpperCase().includes("SOCLE"));

    if (!socleFormations.length) {
        return { html: `<span style="color:#64748b;">Catalogue non chargé</span>`, totalUtile: 0, totalReel: 0, totalAFaire: 0, libelleTotal: "0 / 0 h" };
    }

    const profilsAgent = new Set([
        ...extraireValeurs(agent.statut),
        ...extraireValeurs(agent.grade),
        ...extraireValeurs(agent.fonction),
        ...extraireValeurs(agent.specialites),
        ...extraireValeurs(agent.competences),
        ...extraireValeurs(agent.engagement),
        ...extraireValeurs(agent.regime)
    ]);

    let totalUtile = 0;
    let totalReel = 0;
    let totalAFaire = 0;

    const itemsHtml = socleFormations.map(f => {
        let quotaRequis = Number(f.quota) || 0;
        let estDispense = false;

        if (Array.isArray(f.modulations) && f.modulations.length > 0) {
            const matchMod = f.modulations.find(m => {
                const profilMod = String(m.profil || "").trim().toUpperCase();
                return profilsAgent.has(profilMod);
            });

            if (matchMod) {
                if (matchMod.dispense === true || matchMod.quota === 0) {
                    estDispense = true;
                } else {
                    quotaRequis = Number(matchMod.quota);
                }
            }
        }

        if (estDispense || quotaRequis === 0) return null;

        totalAFaire = Math.round((totalAFaire + quotaRequis) * 10) / 10;

        const faitReel = heuresAgent[f.id] || heuresAgent[f.libelle] || 0;
        const faitUtile = Math.min(faitReel, quotaRequis);

        totalReel = Math.round((totalReel + faitReel) * 10) / 10;
        totalUtile = Math.round((totalUtile + faitUtile) * 10) / 10;

        const faitUtileAffichage = Math.round(faitUtile * 10) / 10;
        const styleClass = faitUtile >= quotaRequis ? "fma-done" : (faitUtile > 0 ? "fma-partial" : "fma-todo");

        return `<span class="fma-item"><span style="color:#0284c7; font-weight:600;">${escapeHtml(f.libelle)} :</span> <span class="${styleClass}">${faitUtileAffichage}/${quotaRequis}h</span></span>`;
    }).filter(Boolean);

    let libelleTotal = `${totalUtile} / ${totalAFaire} h`;
    if (totalReel > totalUtile) {
        libelleTotal += ` <small style="color:#64748b; font-weight:normal; font-size:0.8em;">(réel : ${totalReel}h)</small>`;
    }

    return {
        html: itemsHtml.join(" | ") || `<span style="color:#64748b;">Aucun socle requis</span>`,
        totalUtile,
        totalReel,
        totalAFaire,
        libelleTotal
    };
}

function genererAvancementSpecialites(agent) {
    const specAgentBrutes = (agent.specialites || []).map(s => s.trim().toUpperCase()).filter(Boolean);
    if (!specAgentBrutes.length) {
        return { html: `<span style="color:#94a3b8;">Aucune spé.</span>`, totalUtile: 0, totalReel: 0, totalAFaire: 0, libelleTotal: "0 / 0 h" };
    }

    const specAgentBase = specAgentBrutes.map(s => s.replace(/\s*\d+$/, ""));
    const heuresAgent = cumulHeuresParAgent[agent.id] || {};

    const formationsSpec = catalogueInitial.filter(f => {
        const typeF = (f.type || "").trim().toUpperCase();
        
        const estSocle = typeF.includes("SOCLE") || typeF.includes("COMMUN");
        if (estSocle) return false;

        const activiteF = (f.activite || "").trim().toUpperCase();
        const estTypeSpec = typeF.includes("SPEC") || typeF.includes("SPÉCIALITÉ");

        const matchActivite = activiteF && specAgentBase.some(s => s === activiteF || activiteF.includes(s) || s.includes(activiteF));

        const profils = [
            ...(Array.isArray(f.profils) ? f.profils : []),
            ...extraireValeurs(f.modulations?.map(m => m?.profil).filter(Boolean) || [])
        ].map(v => String(v).trim().toUpperCase());

        const matchProfil = profils.some(p => specAgentBrutes.includes(p) || specAgentBase.includes(p));

        return (estTypeSpec || matchActivite || matchProfil) && (matchActivite || matchProfil);
    });

    if (!formationsSpec.length) {
        return { html: `<span style="color:#94a3b8;">Aucun suivi requis</span>`, totalUtile: 0, totalReel: 0, totalAFaire: 0, libelleTotal: "0 / 0 h" };
    }

    let totalUtile = 0;
    let totalReel = 0;
    let totalAFaire = 0;

    const itemsHtml = formationsSpec.map(f => {
        const quotaRequis = Number(f.quota) || 0;
        if (!quotaRequis) return null;

        totalAFaire = Math.round((totalAFaire + quotaRequis) * 10) / 10;

        const faitReel = heuresAgent[f.id] || heuresAgent[f.libelle] || 0;
        const faitUtile = Math.min(faitReel, quotaRequis);

        totalReel = Math.round((totalReel + faitReel) * 10) / 10;
        totalUtile = Math.round((totalUtile + faitUtile) * 10) / 10;

        const faitUtileAffichage = Math.round(faitUtile * 10) / 10;
        const styleClass = faitUtile >= quotaRequis ? "fma-done" : (faitUtile > 0 ? "fma-partial" : "fma-todo");

        return `<span class="fma-item"><span style="color:#8b5cf6; font-weight:600;">${escapeHtml(f.libelle)} :</span> <span class="${styleClass}">${faitUtileAffichage}/${quotaRequis}h</span></span>`;
    }).filter(Boolean);

    let libelleTotal = `${totalUtile} / ${totalAFaire} h`;
    if (totalReel > totalUtile) {
        libelleTotal += ` <small style="color:#64748b; font-weight:normal; font-size:0.8em;">(réel : ${totalReel}h)</small>`;
    }

    return {
        html: itemsHtml.join(" | ") || `<span style="color:#64748b;">0/0h</span>`,
        totalUtile,
        totalReel,
        totalAFaire,
        libelleTotal
    };
}

function extraireValeurs(champ) {
    if (!champ) return [];
    if (Array.isArray(champ)) {
        return champ.flatMap(v => String(v).split(/[,/;]/)).map(v => v.trim().toUpperCase()).filter(Boolean);
    }
    return String(champ).split(/[,/;]/).map(v => v.trim().toUpperCase()).filter(Boolean);
}

function reconstruireCumulsDepuisHistorique() {
    cumulHeuresParAgent = {};
    historiqueSaisiesFMPA.forEach(row => {
        const agent = tableauAgentsRH.find(a => a.matricule === row.matricule);
        if (!agent) return;

        const formation = trouverFormationHistorique(row.formation);
        if (!formation) return;

        const duree = calculerDureeEntreHeures(row.heureDebut, row.heureFin);
        if (duree <= 0) return;

        if (!cumulHeuresParAgent[agent.id]) cumulHeuresParAgent[agent.id] = {};
        const cle = formation.id || formation.libelle;
        cumulHeuresParAgent[agent.id][cle] = (cumulHeuresParAgent[agent.id][cle] || 0) + duree;
    });
}

function trouverFormationHistorique(valeur) {
    const texte = String(valeur || '').trim().toLowerCase();
    return catalogueInitial.find(f => 
        String(f.id || '').trim().toLowerCase() === texte || 
        String(f.libelle || '').trim().toLowerCase() === texte
    );
}

function toggleAgent(idAgent) {
    if (agentsSelectionnes.has(idAgent)) {
        agentsSelectionnes.delete(idAgent);
    } else {
        agentsSelectionnes.add(idAgent);
    }
    filtrerEtAfficherTableau();
}

function basculerToutSelectionner(e) {
    const isChecked = e.target.checked;
    const checkboxes = document.querySelectorAll(".chk-agent");
    checkboxes.forEach(chk => {
        chk.checked = isChecked;
        if (isChecked) agentsSelectionnes.add(chk.value);
        else agentsSelectionnes.delete(chk.value);
    });
    filtrerEtAfficherTableau();
}

function majStatutSelection() {
    const count = agentsSelectionnes.size;
    const statusEl = document.getElementById("selection-status");
    const btnValider = document.getElementById("btn-valider-groupe");
    if (statusEl) statusEl.textContent = `👥 ${count} agent(s) sélectionné(s)`;
    if (btnValider) btnValider.disabled = count === 0 || !classeurXLSX;
}

function reinitialiserFormulaire() {
    document.getElementById("form-saisie-groupee")?.reset();
    
    const dateInput = document.getElementById("saisie-date");
    if (dateInput) dateInput.valueAsDate = new Date();

    const selectAct = document.getElementById("saisie-activite");
    if (selectAct) selectAct.value = "";

    const selectTheme = document.getElementById("saisie-theme");
    if (selectTheme) {
        selectTheme.innerHTML = '<option value="">-- Choisir d\'abord un domaine --</option>';
        selectTheme.disabled = true;
    }

    calculerDuree();
}

async function validerSaisieGroupee(e) {
    e.preventDefault();

    if (!classeurXLSX) {
        alert("Ouvrez d'abord FMPA-RH.xlsx.");
        return;
    }

    const duree = calculerDuree();
    const dateFormation = document.getElementById("saisie-date")?.value;
    const heureDebut = document.getElementById("saisie-heure-debut")?.value;
    const heureFin = document.getElementById("saisie-heure-fin")?.value;
    const idFormation = document.getElementById("saisie-theme")?.value;
    const formateur = document.getElementById("saisie-formateur")?.value.trim() || "";
    const commentaires = document.getElementById("saisie-commentaires")?.value.trim() || "";
    
    if (!agentsSelectionnes.size) {
        alert("Veuillez sélectionner au moins un agent.");
        return;
    }

    if (!dateFormation || !idFormation || duree <= 0) {
        alert("Veuillez sélectionner une formation valide et renseigner les heures.");
        return;
    }

    const formationObj = catalogueInitial.find(f => f.id === idFormation);
    if (!formationObj) {
        alert("Formation non trouvée dans le catalogue.");
        return;
    }

    // --- CONTRÔLE SUR LES MODULATIONS D'ENGAGEMENT ET SPÉCIALITÉS ---
    const agentsBloques = [];
    const estSpecialite = formationObj.type && String(formationObj.type).toLowerCase().includes("spé");

    agentsSelectionnes.forEach(idAgent => {
        const agent = tableauAgentsRH.find(a => a.id === idAgent);
        if (!agent) return;

        // 1. CONTRÔLE SPÉCIALITÉ
        if (estSpecialite) {
            const aLaSpecialite = estFormationRequiseSpe(agent, formationObj);

            if (!aLaSpecialite) {
                agentsBloques.push(`${agent.nom} ${agent.prenom} (Spécialité non détenue)`);
                return;
            }
        }

        // 2. CONTRÔLE SOCLE COMMUN (Modulation sous forme de tableau ou texte)
        const engagementAgent = String(agent.engagement || "").trim().toLowerCase();

        if (Array.isArray(formationObj.modulations)) {
            // Cas 1 : Tableau d'objets JSON (ex: [{"profil":"SUAP/PPABE","quota":0,"dispense":true}])
            const dispenseTrouvee = formationObj.modulations.some(mod => {
                const profilMod = String(mod.profil || mod.engagement || "").trim().toLowerCase();
                const estDispenseParQuota = mod.quota === 0 || mod.dispense === true;
                
                const correspondanceProfil = engagementAgent === profilMod || 
                                              engagementAgent.includes(profilMod) || 
                                              profilMod.includes(engagementAgent);

                return correspondanceProfil && estDispenseParQuota;
            });

            if (dispenseTrouvee) {
                agentsBloques.push(`${agent.nom} ${agent.prenom} (Engagement "${agent.engagement}" dispensé)`);
                return;
            }
        } else if (typeof formationObj.modulations === "string" && formationObj.modulations.includes(":")) {
            // Cas 2 : Chaîne de texte classique (ex: "SUAP, SUAP/PPABE : 0")
            const parties = formationObj.modulations.split(":");
            const engagementsPart = parties[0].trim();
            const quota = parseFloat(parties[1].trim());

            if (quota === 0) {
                const listeEngagementsDispenses = engagementsPart.split(",").map(i => i.trim().toLowerCase());
                const estDispense = listeEngagementsDispenses.some(disp => engagementAgent.includes(disp) || disp.includes(engagementAgent));

                if (estDispense) {
                    agentsBloques.push(`${agent.nom} ${agent.prenom} (Engagement "${agent.engagement}" dispensé)`);
                    return;
                }
            }
        }

        // 3. AUTRE DISPENSE ÉVENTUELLE
        if (typeof verifierDispense === "function" && verifierDispense(agent, formationObj)) {
            agentsBloques.push(`${agent.nom} ${agent.prenom} (Dispensé)`);
        }
    });

    if (agentsBloques.length > 0) {
        alert("❌ Saisie impossible !\nCertains agents ne sont pas autorisés pour cette formation :\n\n- " + agentsBloques.join("\n- "));
        return; // Interrompt la saisie
    }

    // --- SUITE DE LA LOGIQUE D'ENREGISTREMENT ---
    const conflits = [];

    agentsSelectionnes.forEach(idAgent => {
        const agent = tableauAgentsRH.find(a => a.id === idAgent);
        if (!agent) return;

        const conflit = verifierChevauchementHoraire(agent.matricule, dateFormation, heureDebut, heureFin);
        if (conflit) {
            conflits.push(`Agent : ${agent.nom} ${agent.prenom} (déjà inscrit à "${conflit.formation}" de ${conflit.heureDebut} à ${conflit.heureFin})`);
        }
    });

    let agentFormateur = null;
    if (formateur) {
        agentFormateur = tableauAgentsRH.find(a => {
            const nomComplet = `${a.grade ? a.grade + ' ' : ''}${a.nom} ${a.prenom}`.toLowerCase();
            return nomComplet.includes(formateur.toLowerCase()) || `${a.nom} ${a.prenom}`.toLowerCase() === formateur.toLowerCase();
        });

        if (agentFormateur) {
            const conflitFormateur = verifierChevauchementHoraire(agentFormateur.matricule, dateFormation, heureDebut, heureFin);
            if (conflitFormateur) {
                conflits.push(`Formateur : ${agentFormateur.nom} ${agentFormateur.prenom} (déjà inscrit à "${conflitFormateur.formation}" de ${conflitFormateur.heureDebut} à ${conflitFormateur.heureFin})`);
            }
        }
    }

    if (conflits.length > 0) {
        alert("❌ Impossible d'enregistrer la saisie, chevauchement d'horaires détecté :\n\n" + conflits.join("\n"));
        return;
    }

    const dateSaisie = obtenirDateSaisie();

    agentsSelectionnes.forEach(idAgent => {
        const agent = tableauAgentsRH.find(a => a.id === idAgent);
        if (!agent) return;

        historiqueSaisiesFMPA.push({
            matricule: agent.matricule,
            date: dateFormation,
            heureDebut,
            heureFin,
            formation: formationObj.libelle,
            formateur,
            commentaires: commentaires,
            dateSaisie
        });

        if (!cumulHeuresParAgent[idAgent]) cumulHeuresParAgent[idAgent] = {};
        const cle = formationObj.id;
        cumulHeuresParAgent[idAgent][cle] = (cumulHeuresParAgent[idAgent][cle] || 0) + duree;
    });

    if (agentFormateur && !agentsSelectionnes.has(agentFormateur.id)) {
        historiqueSaisiesFMPA.push({
            matricule: agentFormateur.matricule,
            date: dateFormation,
            heureDebut,
            heureFin,
            formation: formationObj.libelle,
            formateur: `${agentFormateur.nom} ${agentFormateur.prenom}`,
            commentaires: `${commentaires ? commentaires + ' — ' : ''}(Animation / Formateur)`,
            dateSaisie
        });

        if (!cumulHeuresParAgent[agentFormateur.id]) cumulHeuresParAgent[agentFormateur.id] = {};
        const cle = formationObj.id;
        cumulHeuresParAgent[agentFormateur.id][cle] = (cumulHeuresParAgent[agentFormateur.id][cle] || 0) + duree;
    }

    reconstruireFeuilleHistorique();

    const nombreAgents = agentsSelectionnes.size;
    agentsSelectionnes.clear();
    const selectAll = document.getElementById("select-all");
    if (selectAll) selectAll.checked = false;

    reinitialiserFormulaire();
    filtrerEtAfficherTableau();

    if (fichierHandleXLSX) {
        try {
            await enregistrerFichierXLSX();
            alert(`Saisie enregistrée et FMPA-RH.xlsx sauvegardé.\n${duree}h ajoutée(s) pour ${nombreAgents} agent(s).`);
        } catch (err) {
            console.error(err);
            alert(`Saisie enregistrée en mémoire mais échec d'écriture Excel :\n${err.message}`);
        }
    } else {
        alert(`Saisie enregistrée en mémoire.\nUtilisez la sauvegarde directe.`);
    }
}

function reconstruireFeuilleHistorique() {
    if (!classeurXLSX) return;
    const donnees = [
        HEADERS_HISTORIQUE,
        ...historiqueSaisiesFMPA.map(row => [
            row.matricule,
            row.date,
            row.heureDebut,
            row.heureFin,
            row.formation,
            row.formateur,
            row.commentaires,
            row.dateSaisie
        ])
    ];
    classeurXLSX.Sheets.historiqueSuivi = XLSX.utils.aoa_to_sheet(donnees);
}

async function enregistrerFichierXLSX() {
    if (!classeurXLSX) return;
    reconstruireFeuilleHistorique();

    const buffer = XLSX.write(classeurXLSX, { bookType: "xlsx", type: "array" });

    if (fichierHandleXLSX) {
        const writable = await fichierHandleXLSX.createWritable();
        try {
            await writable.write(buffer);
            await writable.close();
        } catch (err) {
            try { await writable.abort(); } catch (_) {}
            throw err;
        }
        afficherStatut(`🟢 ${nomFichierXLSX} sauvegardé — ${new Date().toLocaleTimeString("fr-FR")}`);
        return;
    }

    const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = nomFichierXLSX || "FMPA-RH.xlsx";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
}

function obtenirDateSaisie() {
    const maintenant = new Date();
    const pad = n => String(n).padStart(2, "0");
    return `${maintenant.getFullYear()}-${pad(maintenant.getMonth() + 1)}-${pad(maintenant.getDate())} ${pad(maintenant.getHours())}:${pad(maintenant.getMinutes())}:${pad(maintenant.getSeconds())}`;
}

function afficherStatut(message, estErreur = false) {
    // 1. Recherche d'une zone de statut (priorité à la modale si ouverte, sinon page principale)
    const zoneStatutModale = document.getElementById("statut-modale-historique");
    const zoneStatutPrincipale = document.getElementById("zone-statut") || document.getElementById("statut-message");

    const cible = zoneStatutModale || zoneStatutPrincipale;

    if (cible) {
        cible.textContent = message;
        cible.style.color = estErreur ? "#dc3545" : "#198754"; // Rouge si erreur, vert si succès
        cible.style.fontWeight = "bold";
        cible.style.display = "block";

        // Effacement automatique après 4 secondes
        setTimeout(() => {
            cible.textContent = "";
        }, 4000);
    } else {
        // Sécurité si aucun élément HTML n'est prévu pour afficher le texte
        alert((estErreur ? "❌ " : "ℹ️ ") + message);
    }
}

function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function escapeJs(value) {
    return String(value ?? "").replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function annulerSaisie() {
    reinitialiserFormulaire();
    agentsSelectionnes.clear();
    const selectAll = document.getElementById("select-all");
    if (selectAll) selectAll.checked = false;
    filtrerEtAfficherTableau();
}

async function hacherTexte(texte) {
    const encoder = new TextEncoder();
    const data = encoder.encode(texte);
    const hashBuffer = await crypto.subtle.digest("SHA-256", data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

function obtenirHashAdminDepuisExcel() {
    try {
        if (typeof classeurXLSX !== "undefined" && classeurXLSX?.Sheets?.["Parametres"]) {
            const sheetParam = classeurXLSX.Sheets["Parametres"];
            
            if (sheetParam["B2"] && sheetParam["B2"].v !== undefined && String(sheetParam["B2"].v).trim() !== "") {
                return String(sheetParam["B2"].v).trim();
            }
            
            const data = XLSX.utils.sheet_to_json(sheetParam, { header: 1 });
            if (data && data[1] && data[1][1] !== undefined && String(data[1][1]).trim() !== "") {
                return String(data[1][1]).trim();
            }
        }
    } catch (e) {
        console.error("Erreur lors de la lecture du Hash Excel :", e);
    }
    
    return HASH_DEFAUT_SECOURS;
}

async function verifierCodeAdmin() {
    const inputCode = document.getElementById("hist-code-admin");
    const inputWact = document.getElementById("hist-ref-wact");
    const btnChangerCode = document.getElementById("btn-changer-code-admin");
    if (!inputCode) return;

    const saisie = inputCode.value.trim();
    const hashValide = obtenirHashAdminDepuisExcel();
    const saisieHash = await hacherTexte(saisie);

    if (saisieHash === hashValide) {
        estAdminDeverrouille = true;
        inputCode.style.border = "2px solid #16a34a";
        inputCode.style.backgroundColor = "#dcfce7";
        
        if (inputWact) {
            inputWact.disabled = false;
            inputWact.style.backgroundColor = "#ffffff";
            inputWact.style.cursor = "pointer";
        }

        if (btnChangerCode) btnChangerCode.style.display = "inline-block";

    } else {
        estAdminDeverrouille = false;
        inputCode.style.border = "";
        inputCode.style.backgroundColor = "";
        
        if (inputWact) {
            inputWact.disabled = true;
            inputWact.style.backgroundColor = "#e2e8f0";
            inputWact.style.cursor = "not-allowed";
        }

        if (btnChangerCode) btnChangerCode.style.display = "none";
    }

    afficherHistorique();
}

async function modifierMotDePasseAdmin() {
    if (!estAdminDeverrouille) {
        alert("Veuillez d'abord déverrouiller l'accès administrateur.");
        return;
    }

    const nouveauCode = prompt("Saisissez le NOUVEAU mot de passe administrateur :");
    if (!nouveauCode || !nouveauCode.trim()) {
        alert("Changement annulé (mot de passe vide).");
        return;
    }

    const confirmation = prompt("Confirmez le nouveau mot de passe :");
    if (nouveauCode.trim() !== confirmation?.trim()) {
        alert("Les deux mots de passe ne correspondent pas !");
        return;
    }

    const nouveauHash = await hacherTexte(nouveauCode.trim());

    if (typeof classeurXLSX !== "undefined" && classeurXLSX.Sheets) {
        const dateRefExistante = document.getElementById("hist-ref-wact")?.value || "";

        if (!classeurXLSX.Sheets["Parametres"]) {
            const newSheet = XLSX.utils.aoa_to_sheet([
                ["DateRefWact", dateRefExistante],
                ["CodeAdminHash", nouveauHash]
            ]);
            XLSX.utils.book_append_sheet(classeurXLSX, newSheet, "Parametres");
        } else {
            XLSX.utils.sheet_add_aoa(
                classeurXLSX.Sheets["Parametres"], 
                [["CodeAdminHash", nouveauHash]], 
                { origin: "A2" }
            );
        }

        if (typeof fichierHandleXLSX !== "undefined" && fichierHandleXLSX) {
            await enregistrerFichierXLSX();
            alert("🔑 Nouveau mot de passe enregistré avec succès dans le fichier Excel !");
            verifierCodeAdmin();
        } else {
            alert("⚠️ Nouveau mot de passe pris en compte pour la session, mais le fichier Excel n'a pas pu être sauvegardé sur le disque.");
        }
    }
}

async function enregistrerChangementDateWact(e) {
    const nouvelleDate = e.target.value;
    afficherHistorique();

    if (typeof classeurXLSX !== "undefined" && classeurXLSX.Sheets) {
        if (!classeurXLSX.Sheets["Parametres"]) {
            const hashActuel = obtenirHashAdminDepuisExcel();
            const newSheet = XLSX.utils.aoa_to_sheet([
                ["DateRefWact", nouvelleDate],
                ["CodeAdminHash", hashActuel]
            ]);
            XLSX.utils.book_append_sheet(classeurXLSX, newSheet, "Parametres");
        } else {
            XLSX.utils.sheet_add_aoa(
                classeurXLSX.Sheets["Parametres"], 
                [["DateRefWact", nouvelleDate]], 
                { origin: "A1" }
            );
        }

        if (typeof fichierHandleXLSX !== "undefined" && fichierHandleXLSX) {
            await enregistrerFichierXLSX();
        }
    }
}

function ouvrirModalHistorique() {
    indexEnEdition = null;
    
    const inputCode = document.getElementById("hist-code-admin");
    const inputWact = document.getElementById("hist-ref-wact");
    const btnChangerCode = document.getElementById("btn-changer-code-admin");

    if (inputCode) {
        inputCode.value = "";
        inputCode.style.border = "";
        inputCode.style.backgroundColor = "";
    }

    if (inputWact) {
        inputWact.disabled = true;
        inputWact.style.backgroundColor = "#e2e8f0";
        inputWact.style.cursor = "not-allowed";
    }

    if (btnChangerCode) btnChangerCode.style.display = "none";

    estAdminDeverrouille = false;
    
    const modal = document.getElementById("modal-historique");
    if (modal) modal.style.display = "flex";
    
    afficherHistorique();
}

async function fermerModalHistorique() {
    // 1. Sauvegarder les commentaires en cours si l'utilisateur quitte sans flouter la zone
    const inputsCommentaires = document.querySelectorAll('.input-commentaire-libre');
    inputsCommentaires.forEach(input => {
        const idx = input.getAttribute('data-index');
        if (idx !== null && historiqueSaisiesFMPA[idx]) {
            historiqueSaisiesFMPA[idx].commentaires = input.value.trim();
        }
    });

    indexEnEdition = null;
    estAdminDeverrouille = false; 

    const inputCode = document.getElementById("hist-code-admin");
    const inputWact = document.getElementById("hist-ref-wact");
    const btnChangerCode = document.getElementById("btn-changer-code-admin");

    if (inputCode) {
        inputCode.value = "";
        inputCode.style.border = "";
        inputCode.style.backgroundColor = "";
    }

    if (inputWact) {
        inputWact.disabled = true;
        inputWact.style.backgroundColor = "#e2e8f0";
        inputWact.style.cursor = "not-allowed";
    }

    if (btnChangerCode) btnChangerCode.style.display = "none";

    const modal = document.getElementById("modal-historique");
    if (modal) modal.style.display = "none";

    // 2. Mettre à jour la feuille Excel d'historique avec les nouveaux commentaires
    reconstruireFeuilleHistorique();

    // 3. Sauvegarder les paramètres W@CT / Hash et écrire dans le fichier
    const dateRefWact = document.getElementById("hist-ref-wact")?.value || "";

    if (typeof classeurXLSX !== "undefined" && classeurXLSX.Sheets) {
        if (!classeurXLSX.Sheets["Parametres"]) {
            const hashActuel = obtenirHashAdminDepuisExcel();
            const newSheet = XLSX.utils.aoa_to_sheet([
                ["DateRefWact", dateRefWact],
                ["CodeAdminHash", hashActuel]
            ]);
            XLSX.utils.book_append_sheet(classeurXLSX, newSheet, "Parametres");
        } else {
            XLSX.utils.sheet_add_aoa(
                classeurXLSX.Sheets["Parametres"], 
                [["DateRefWact", dateRefWact]], 
                { origin: "A1" }
            );
        }

        // Écriture physique sur le disque via l'API File System Access
        if (typeof fichierHandleXLSX !== "undefined" && fichierHandleXLSX) {
            try {
                await enregistrerFichierXLSX();
            } catch (err) {
                console.error("Erreur lors de la sauvegarde automatique des commentaires :", err);
            }
        }
    }
}

function afficherHistorique() {
    const tbody = document.getElementById("tbody-historique");
    if (!tbody) return;

    const filterNom = document.getElementById("hist-search-agent")?.value.toLowerCase().trim() || "";
    const filterDate = document.getElementById("hist-search-date")?.value || "";
    const dateRefWact = document.getElementById("hist-ref-wact")?.value || "";

    tbody.innerHTML = "";

    if (!Array.isArray(historiqueSaisiesFMPA) || historiqueSaisiesFMPA.length === 0) {
        tbody.innerHTML = `<tr><td colspan="11" style="text-align:center; padding:20px;">Aucune donnée d'historique disponible.</td></tr>`;
        return;
    }

    const historiqueTrie = historiqueSaisiesFMPA
        .map((row, realIndex) => ({ row, realIndex }))
        .sort((a, b) => {
            const dateA = String(a.row.dateSaisie || "");
            const dateB = String(b.row.dateSaisie || "");
            return dateB.localeCompare(dateA);
        });

    historiqueTrie.forEach(({ row, realIndex }) => {
        const agent = Array.isArray(tableauAgentsRH) ? tableauAgentsRH.find(a => String(a.matricule) === String(row.matricule)) : null;
        const nomAgentComplet = agent ? `${agent.nom} ${agent.prenom}` : `Matricule : ${row.matricule || "-"}`;
        const equipeAgent = agent ? agent.equipe : "-";

        if (filterNom && !nomAgentComplet.toLowerCase().includes(filterNom)) return;
        if (filterDate && row.date !== filterDate) return;

        const estFormateur = row.commentaires?.includes("(Animation / Formateur)") || 
            (row.formateur && nomAgentComplet.toLowerCase().includes(row.formateur.toLowerCase()));

        const formationObj = Array.isArray(catalogueInitial) ? catalogueInitial.find(f => f.libelle === row.formation || f.id === row.formation) : null;
        const activite = formationObj ? formationObj.activite : "-";
        const dateSaisieSeule = (row.dateSaisie || "").split(" ")[0] || "-";

        const estClotureLigne = Boolean(row.cloture || row.dateCloture || row.statut === "clôturé");
        const estClotureWact = Boolean(dateRefWact && dateSaisieSeule !== "-" && dateSaisieSeule <= dateRefWact);
        const estCloture = estClotureLigne || estClotureWact;

        const tr = document.createElement("tr");
        if (estCloture) tr.classList.add("tr-cloture");

        let nomHtml = estFormateur 
            ? `<span class="nom-agent-formateur">🎓 <strong>${escapeHtml(nomAgentComplet)}</strong></span> <span class="badge-formateur">Formateur</span>`
            : `<strong>${escapeHtml(nomAgentComplet)}</strong>`;

        const duree = typeof calculerDureeEntreHeures === "function" ? calculerDureeEntreHeures(row.heureDebut, row.heureFin) : "0";

                if (indexEnEdition === realIndex && estAdminDeverrouille && !estCloture) {
            tr.classList.add("tr-editing");

            let optionsFormations = (catalogueInitial || []).map(f => {
                const isSelected = (f.libelle === row.formation || f.id === row.formation) ? "selected" : "";
                return `<option value="${escapeHtml(f.libelle)}" ${isSelected}>${escapeHtml(f.libelle)}</option>`;
            }).join("");

            tr.innerHTML = `
                <td>${nomHtml}</td>
                <td>${escapeHtml(equipeAgent)}</td>
                <td>${escapeHtml(row.date)}</td>
                <td><input type="date" id="edit-datesaisie-${realIndex}" class="input-inline" value="${escapeHtml(dateSaisieSeule !== '-' ? dateSaisieSeule : '')}"></td>
                <td id="edit-activite-${realIndex}"><strong>${escapeHtml(activite)}</strong></td>
                <td>
                    <select id="edit-formation-${realIndex}" class="input-inline" onchange="majActiviteEdition(${realIndex})">
                        ${optionsFormations}
                    </select>
                </td>
                <td><input type="time" id="edit-hdebut-${realIndex}" class="input-inline" value="${row.heureDebut || ''}" oninput="calculerDureeEdition(${realIndex})"></td>
                <td><input type="time" id="edit-hfin-${realIndex}" class="input-inline" value="${row.heureFin || ''}" oninput="calculerDureeEdition(${realIndex})"></td>
                <td><strong id="edit-duree-${realIndex}">${duree} h</strong></td>
                <td>
                    <button type="button" class="btn-act-save" onclick="sauvegarderLigneHistorique(${realIndex})">💾 Enregistrer</button>
                    <button type="button" class="btn-act-cancel" onclick="annulerEditionHistorique()">✖ Fermer</button>
                </td>
                <td>
                    <textarea 
                        class="input-commentaire-libre" 
                        data-index="${realIndex}" 
                        rows="2" 
                        style="width: 100%; resize: vertical; font-size: 0.85rem; padding: 4px; border: 1px solid #cbd5e1; border-radius: 4px;"
                        placeholder="Commentaire..."
                        onchange="mettreAJourCommentaireMemoire(${realIndex}, this.value)"
                    >${escapeHtml(row.commentaires || "")}</textarea>
                </td>
            `;
        }
 
        else {
            let colActions = "";
            if (estCloture) {
                colActions = `<span class="badge-cloture">🔒 Web@ct Saisi 🔵</span>`;
            } else if (!estAdminDeverrouille) {
                colActions = `<span class="badge-verrouille">🔒 Web@ct à Saisir 🔴</span>`;
            } else {
                colActions = `
                    <button type="button" class="btn-act-mod" onclick="activerEditionHistorique(${realIndex})">✏️ Modifier</button>
                    <button type="button" class="btn-act-del" onclick="supprimerLigneHistorique(${realIndex})">Annuler 🗑️</button>
                `;
            }

            const champCommentaire = !estCloture 
                ? `<textarea 
                        class="input-commentaire-libre" 
                        data-index="${realIndex}" 
                        rows="1" 
                        style="width: 100%; resize: vertical; font-size: 0.82rem; padding: 3px; border: 1px solid #cbd5e1; border-radius: 4px;"
                        placeholder="Saisir remarque..."
                        onchange="mettreAJourCommentaireMemoire(${realIndex}, this.value)"
                   >${escapeHtml(row.commentaires || "")}</textarea>`
                : `<span style="font-size:0.85rem; color:#475569;">${escapeHtml(row.commentaires || "-")}</span>`;

            tr.innerHTML = `
                <td>${nomHtml}</td>
                <td>${escapeHtml(equipeAgent)}</td>
                <td>${escapeHtml(row.date)}</td>
                <td>${escapeHtml(dateSaisieSeule)}</td>
                <td><strong>${escapeHtml(activite)}</strong></td>
                <td>${escapeHtml(row.formation)}</td>
                <td>${escapeHtml(row.heureDebut)}</td>
                <td>${escapeHtml(row.heureFin)}</td>
                <td><strong>${duree} h</strong></td>
                <td>${colActions}</td>
                <td>${champCommentaire}</td>
            `;
        }

        tbody.appendChild(tr);
    });
}

function mettreAJourCommentaireMemoire(index, texte) {
    if (historiqueSaisiesFMPA[index]) {
        historiqueSaisiesFMPA[index].commentaires = texte.trim();
    }
}

function filtrerHistorique() {
    afficherHistorique();
}

function reinitialiserFiltresHistorique() {
    // 1. Réinitialisation des champs accessibles à tous
    const inputAgent = document.getElementById("filtre-agent"); // ou l'ID de ton champ Agent
    const inputDateFormation = document.getElementById("filtre-date-formation");

    if (inputAgent) inputAgent.value = "";
    if (inputDateFormation) inputDateFormation.value = "";

    // 2. Le champ Date Réf. W@ct NE S'EFFACE QUE SI l'Admin est déverrouillé
    const inputDateRef = document.getElementById("filtre-date-ref");
    if (inputDateRef) {
        if (estAdminDeverrouille) {
            inputDateRef.value = ""; // Effacement autorisé pour l'Admin
        } else {
            // Optionnel : avertir si l'utilisateur essaie de réinitialiser alors qu'une date W@ct est saisie
            if (inputDateRef.value !== "") {
                afficherStatut("🔒 La date Réf. W@ct est conservée (code Admin requis pour la réinitialiser).", true);
            }
        }
    }

    // 3. Rafraîchir l'affichage du tableau
    if (typeof filtrerEtAfficherTableau === "function") {
        filtrerEtAfficherTableau();
    }
}

function activerEditionHistorique(index) {
    if (!estAdminDeverrouille) return;
    indexEnEdition = index;
    afficherHistorique();
}

function annulerEditionHistorique() {
    indexEnEdition = null;
    afficherHistorique();
}

function majActiviteEdition(index) {
    const valForm = document.getElementById(`edit-formation-${index}`)?.value;
    const fObj = (catalogueInitial || []).find(f => f.libelle === valForm || f.id === valForm);
    const cellAct = document.getElementById(`edit-activite-${index}`);
    if (cellAct) {
        cellAct.innerHTML = `<strong>${escapeHtml(fObj ? fObj.activite : "-")}</strong>`;
    }
}

function calculerDureeEdition(index) {
    const hD = document.getElementById(`edit-hdebut-${index}`)?.value;
    const hF = document.getElementById(`edit-hfin-${index}`)?.value;
    const dureeEl = document.getElementById(`edit-duree-${index}`);
    if (dureeEl && hD && hF && typeof calculerDureeEntreHeures === "function") {
        dureeEl.textContent = `${calculerDureeEntreHeures(hD, hF)} h`;
    }
}

async function sauvegarderLigneHistorique(index) {
    const nDateSaisie = document.getElementById(`edit-datesaisie-${index}`)?.value;
    const nFormation = document.getElementById(`edit-formation-${index}`)?.value;
    const nDebut = document.getElementById(`edit-hdebut-${index}`)?.value;
    const nFin = document.getElementById(`edit-hfin-${index}`)?.value;

    if (!nDateSaisie || !nFormation || !nDebut || !nFin) {
        alert("Veuillez renseigner tous les champs (Date Saisie, Formation, Début et Fin).");
        return;
    }

    const item = historiqueSaisiesFMPA[index];
    item.formation = nFormation;
    item.heureDebut = nDebut;
    item.heureFin = nFin;

    // Conserve l'heure existante (ou 00:00:00 par défaut) avec la nouvelle date choisie
    const heureExistante = (item.dateSaisie && item.dateSaisie.includes(" ")) 
        ? item.dateSaisie.split(" ")[1] 
        : "00:00:00";
    item.dateSaisie = `${nDateSaisie} ${heureExistante}`;

    indexEnEdition = null;

    if (typeof reconstruireCumulsDepuisHistorique === "function") reconstruireCumulsDepuisHistorique();
    if (typeof filtrerEtAfficherTableau === "function") filtrerEtAfficherTableau();
    afficherHistorique();

    if (typeof fichierHandleXLSX !== "undefined" && fichierHandleXLSX) {
        await enregistrerFichierXLSX();
    }
}


async function supprimerLigneHistorique(index) {
    if (!estAdminDeverrouille) return;
    if (!confirm("Voulez-vous vraiment annuler cette saisie ?")) return;

    historiqueSaisiesFMPA.splice(index, 1);
    indexEnEdition = null;

    if (typeof reconstruireCumulsDepuisHistorique === "function") reconstruireCumulsDepuisHistorique();
    if (typeof filtrerEtAfficherTableau === "function") filtrerEtAfficherTableau();
    afficherHistorique();

    if (typeof fichierHandleXLSX !== "undefined" && fichierHandleXLSX) {
        await enregistrerFichierXLSX();
    }
}

function exporterHistoriquePDF() {
    if (!window.jspdf || !window.jspdf.jsPDF) {
        alert("La bibliothèque jsPDF n'est pas chargée.");
        return;
    }

    const tbody = document.getElementById("tbody-historique");
    if (!tbody) {
        alert("Impossible de trouver le tableau d'historique.");
        return;
    }

    // Lit toutes les lignes présentes dans le tableau, même cachées par le scroll
    const trs = Array.from(tbody.querySelectorAll("tr"));
    const lignesVisibles = trs.filter(tr => {
        return tr.querySelectorAll("td").length > 1 && tr.style.display !== "none";
    });

    if (lignesVisibles.length === 0) {
        alert("Aucune donnée à exporter.");
        return;
    }

    const inputRefWact = document.getElementById("hist-ref-wact");
    const dateRefWact = inputRefWact ? inputRefWact.value : "";

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

    doc.setFontSize(16);
    doc.text("Historique des Saisies FMPA-RH", 14, 15);

    const colonnes = [
        "Agent", "Équipe", "Date Formation", "Date Saisie", 
        "Activité", "Thème / Module", "Début", "Fin", "Durée", "Statut", "Commentaires"
    ];

    const lignes = lignesVisibles.map(tr => {
        const tds = tr.querySelectorAll("td");

        // 1. Nom de l'agent (retire les émojis, conserve accents et apostrophes)
        let rawAgentText = tds[0]?.innerText || tds[0]?.textContent || "-";
        rawAgentText = rawAgentText.replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu, '');

        if (/formateur/i.test(rawAgentText)) {
            rawAgentText = rawAgentText.replace(/formateur/gi, '').trim() + " [Formateur]";
        }
        const nomPropre = rawAgentText.replace(/\s+/g, ' ').trim();

        const equipe = tds[1]?.textContent.trim() || "-";
        const dateFormation = tds[2]?.textContent.trim() || "-";
        const dateSaisie = tds[3]?.textContent.trim() || "-";
        const activite = tds[4]?.textContent.trim() || "-";

        // 2. Lecture des champs même si une ligne est ouverte en modification
        const selectForm = tds[5]?.querySelector("select");
        const theme = selectForm ? selectForm.value : (tds[5]?.textContent.trim() || "-");

        const inputDebut = tds[6]?.querySelector("input");
        const debut = inputDebut ? inputDebut.value : (tds[6]?.textContent.trim() || "-");

        const inputFin = tds[7]?.querySelector("input");
        const fin = inputFin ? inputFin.value : (tds[7]?.textContent.trim() || "-");

        const duree = tds[8]?.textContent.trim() || "-";

        // 3. Statut W@ct identique à l'écran
        const tdActionText = tds[9]?.textContent || "";
        const estCloture = tr.classList.contains("tr-cloture") || 
                           (tdActionText.includes("Saisi") && !tdActionText.includes("à Saisir")) ||
                           Boolean(dateRefWact && dateSaisie !== "-" && dateSaisie <= dateRefWact);

        const statutTexte = estCloture ? "Web@ct Saisi" : "Web@ct à Saisir";

        // 4. Récupération des commentaires (textarea si ouvert, span si clôturé)
        const textareaComm = tds[10]?.querySelector("textarea");
        const commentaires = textareaComm 
            ? (textareaComm.value.trim() || "-") 
            : (tds[10]?.textContent.trim() || "-");

        return [nomPropre, equipe, dateFormation, dateSaisie, activite, theme, debut, fin, duree, statutTexte, commentaires];
    });

    doc.autoTable({
        startY: 22,
        head: [colonnes],
        body: lignes,
        theme: "striped",
        styles: { fontSize: 7.5, cellPadding: 2, overflow: 'linebreak' },
        headStyles: { fillColor: [30, 41, 59] },
        columnStyles: {
            0: { cellWidth: 32 },
            5: { cellWidth: 38 },
            10: { cellWidth: 42 }
        },
        didParseCell: function(data) {
            if (data.section === 'body' && data.column.index === 9) {
                if (data.cell.raw === "Web@ct Saisi") {
                    data.cell.styles.textColor = [22, 163, 74];
                    data.cell.styles.fontStyle = 'bold';
                } else if (data.cell.raw === "Web@ct à Saisir") {
                    data.cell.styles.textColor = [220, 38, 38];
                    data.cell.styles.fontStyle = 'bold';
                }
            }
        }
    });

    doc.save(`Historique_FMPA_${new Date().toISOString().slice(0, 10)}.pdf`);
}




// --- GESTION DU BILAN & FICHE ÉQUIPE ---

function ouvrirModalEquipe() {
    const modal = document.getElementById('modal-equipe');
    if (!modal) return;

    modal.style.display = 'flex';
    alimenterSelectEquipeModal();

    const filtrePrincipal = document.getElementById('filter-equipe');
    const selectModal = document.getElementById('modal-select-equipe');
    if (filtrePrincipal && filtrePrincipal.value && selectModal) {
        selectModal.value = filtrePrincipal.value;
    }

    genererFicheEquipe();
}

function fermerModalEquipe() {
    const modal = document.getElementById('modal-equipe');
    if (modal) modal.style.display = 'none';
}

function alimenterSelectEquipeModal() {
    const select = document.getElementById('modal-select-equipe');
    if (!select) return;

    const equipes = [...new Set(tableauAgentsRH.map(a => a.Equipe || a.equipe).filter(Boolean))].sort();
    
    const valeurActuelle = select.value;
    select.innerHTML = '<option value="">-- Choisir une équipe --</option>';
    
    equipes.forEach(eq => {
        const opt = document.createElement('option');
        opt.value = eq;
        opt.textContent = eq;
        select.appendChild(opt);
    });

    if (valeurActuelle) select.value = valeurActuelle;
}

function filtrerAgentsPourModale(listeAgents, filtreModule) {
    if (!Array.isArray(listeAgents)) return [];
    if (!filtreModule || filtreModule.trim() === "") return listeAgents;

    const recherche = filtreModule.toLowerCase().trim();

    return listeAgents.filter(agent => {
        const specialites = Array.isArray(agent.specialites) ? agent.specialites.join(" ") : String(agent.specialites || agent.Specialites || "");
        const competences = Array.isArray(agent.competences) ? agent.competences.join(" ") : String(agent.competences || agent.Competences || "");
        const nomComplet = `${agent.nom || agent.Nom || ''} ${agent.prenom || agent.Prenom || ''}`;
        const infosAgent = `${agent.equipe || agent.Equipe || ""} ${specialites} ${competences} ${nomComplet}`.toLowerCase();

        return infosAgent.includes(recherche);
    });
}

function genererFicheEquipe() {
    const selectEquipe = document.getElementById('modal-select-equipe');
    const conteneurModules = document.getElementById('conteneur-modules-equipe');
    const nomEquipe = selectEquipe ? selectEquipe.value.trim() : '';

    const dateEd = document.getElementById('fiche-equipe-date-edition');
    if (dateEd) dateEd.textContent = new Date().toLocaleDateString('fr-FR');

    if (!nomEquipe) {
        const elNom = document.getElementById('fiche-equipe-nom');
        const elInfos = document.getElementById('fiche-equipe-infos');
        if (elNom) elNom.textContent = "FICHE ÉQUIPE FMA";
        if (elInfos) elInfos.textContent = "Sélectionnez une équipe...";
        if (conteneurModules) conteneurModules.innerHTML = `<div style="text-align:center; padding: 20px; color: #64748b;">Veuillez sélectionner une équipe dans la liste.</div>`;
        mettreAJourJauge('barre-equipe-global', 'txt-pct-equipe-global', 'txt-heures-equipe-global', 0, 0);
        mettreAJourJauge('barre-equipe-socle', 'txt-pct-equipe-socle', null, 0, 0);
        mettreAJourJauge('barre-equipe-spe', 'txt-pct-equipe-spe', null, 0, 0);
        return;
    }

    const epurer = (str) => String(str || '').toLowerCase().replace(/\([^)]*\)/g, '').replace(/[^a-z0-9]/g, '');

    const agentsEquipe = (tableauAgentsRH || []).filter(a => {
        const eqAgent = String(a.equipe || 'Sans équipe').trim();
        return epurer(eqAgent) === epurer(nomEquipe) || eqAgent.toUpperCase() === nomEquipe.toUpperCase();
    });

    const elNom = document.getElementById('fiche-equipe-nom');
    const elInfos = document.getElementById('fiche-equipe-infos');
    if (elNom) elNom.textContent = `BILAN FMA - ÉQUIPE : ${nomEquipe.toUpperCase()}`;
    if (elInfos) elInfos.textContent = `Effectif : ${agentsEquipe.length} agent(s)`;

    const catalogue = catalogueInitial || [];
    if (catalogue.length === 0 || agentsEquipe.length === 0) {
        if (conteneurModules) conteneurModules.innerHTML = `<div style="text-align:center; padding: 20px; color: #64748b;">Aucune donnée ou effectif vide pour cette équipe.</div>`;
        mettreAJourJauge('barre-equipe-global', 'txt-pct-equipe-global', 'txt-heures-equipe-global', 0, 0);
        mettreAJourJauge('barre-equipe-socle', 'txt-pct-equipe-socle', null, 0, 0);
        mettreAJourJauge('barre-equipe-spe', 'txt-pct-equipe-spe', null, 0, 0);
        return;
    }

    const calculerDureesSaisie = (saisie) => {
        if (saisie.duree || saisie.Duree || saisie.heures || saisie.Heures) {
            return parseFloat(saisie.duree || saisie.Duree || saisie.heures || saisie.Heures || 0);
        }
        if (saisie.heureDebut && saisie.heureFin) {
            return calculerDureeEntreHeures(saisie.heureDebut, saisie.heureFin);
        }
        return 0;
    };

    const mapAgentsProps = agentsEquipe.map(agent => {
        const specBrutes = (agent.specialites || []).map(s => String(s).trim().toUpperCase()).filter(Boolean);
        const specBase = specBrutes.map(s => s.replace(/\s*\d+$/, ""));
        const profils = new Set([
            ...extraireValeurs(agent.statut),
            ...extraireValeurs(agent.grade),
            ...extraireValeurs(agent.fonction),
            ...extraireValeurs(agent.specialites),
            ...extraireValeurs(agent.competences),
            ...extraireValeurs(agent.engagement),
            ...extraireValeurs(agent.regime)
        ]);

        return {
            agent,
            matricule: String(agent.matricule || agent.id || ''),
            nomPrenom: `${agent.nom || ''} ${agent.prenom || ''}`.trim(),
            specBrutes,
            specBase,
            profils
        };
    });

    const inputFiltre = document.getElementById('filter-module-equipe');
    const termeFiltre = epurer(inputFiltre ? inputFiltre.value : '');

    const activitesMap = {};
    catalogue.forEach(item => {
        const nomActivite = item.activite || "Général";
        const nomFormation = item.libelle || item.fmpa || item.sequence || "Formation";
        const typeAct = String(item.type || '').toUpperCase();

        if (!activitesMap[nomActivite]) {
            activitesMap[nomActivite] = {
                nom: nomActivite,
                formations: [],
                type: typeAct
            };
        }

        activitesMap[nomActivite].formations.push({
            id: item.id || '',
            nom: nomFormation,
            quotaDefaut: parseFloat(item.quota || 0),
            modulations: item.modulations || [],
            type: typeAct,
            profils: item.profils || []
        });
    });

    let totalUtileGlobal = 0, totalCibleGlobal = 0;
    let totalSocleUtile = 0, totalSocleCible = 0;
    let totalSpeUtile = 0, totalSpeCible = 0;

    let htmlContenu = '';

    Object.values(activitesMap).forEach(act => {
        const estSocle = act.type.includes('SOCLE') || act.type.includes('COMMUN');
        const estSpe = act.type.includes('SPEC') || act.type.includes('SPÉCIALITÉ');

        let actUtile = 0, actCible = 0;
        let htmlFormations = '';

        act.formations.forEach(f => {
            const keyForm = epurer(f.nom);

            if (termeFiltre && !epurer(act.nom).includes(termeFiltre) && !keyForm.includes(termeFiltre)) {
                return;
            }

            let formCibleEquipe = 0;
            let formUtileEquipe = 0;
            const detailsAgents = [];

            mapAgentsProps.forEach(ap => {
                if (!estSocle) {
                    const activiteF = (act.nom || "").trim().toUpperCase();
                    const matchActivite = activiteF && ap.specBase.some(s => s === activiteF || activiteF.includes(s) || s.includes(activiteF));

                    const profilsForm = [
                        ...(Array.isArray(f.profils) ? f.profils : []),
                        ...extraireValeurs(f.modulations?.map(m => m?.profil).filter(Boolean) || [])
                    ].map(v => String(v).trim().toUpperCase());

                    const matchProfil = profilsForm.some(p => ap.specBrutes.includes(p) || ap.specBase.includes(p));

                    if (!matchActivite && !matchProfil) return;
                }

                let quotaAgent = f.quotaDefaut;
                let estDispense = false;

                if (Array.isArray(f.modulations) && f.modulations.length > 0) {
                    const matchMod = f.modulations.find(m => {
                        const profilMod = String(m.profil || "").trim().toUpperCase();
                        return ap.profils.has(profilMod);
                    });

                    if (matchMod) {
                        if (matchMod.dispense === true || matchMod.quota === 0) {
                            estDispense = true;
                        } else {
                            quotaAgent = Number(matchMod.quota);
                        }
                    }
                }

                if (estDispense || quotaAgent === 0) return;

               let hFaites = 0;
                if (Array.isArray(historiqueSaisiesFMPA)) {
                    hFaites = historiqueSaisiesFMPA
                        .filter(s => {
                            const sMat = String(s.matricule || '').trim();
                            const sForm = epurer(s.formation || '');
                            // Correspondance stricte : soit le même ID, soit exactement le même libellé épuré
                            return (sMat === String(ap.matricule || '').trim()) && 
                                   (sForm === keyForm || (f.id && String(s.formation || '').trim() === String(f.id).trim()));
                        })
                        .reduce((sum, s) => sum + calculerDureesSaisie(s), 0);
                }

                hFaites = Math.round(hFaites * 10) / 10;
                quotaAgent = Math.round(quotaAgent * 10) / 10;

                const hUtilesAgent = Math.min(hFaites, quotaAgent);
                const hRestantes = Math.max(0, Math.round((quotaAgent - hFaites) * 10) / 10);

                formCibleEquipe += quotaAgent;
                formUtileEquipe += hUtilesAgent;

                detailsAgents.push({
                    nomPrenom: ap.nomPrenom,
                    hFaites,
                    quotaAgent,
                    hRestantes
                });
            });

            if (formCibleEquipe === 0 && formUtileEquipe === 0) return;

            formUtileEquipe = Math.round(formUtileEquipe * 10) / 10;
            formCibleEquipe = Math.round(formCibleEquipe * 10) / 10;

            detailsAgents.sort((a, b) => b.hRestantes - a.hRestantes);

            const pctForm = formCibleEquipe > 0 ? Math.min(100, Math.round((formUtileEquipe / formCibleEquipe) * 100)) : 100;
            const aJour = formUtileEquipe >= formCibleEquipe;

            actUtile = Math.round((actUtile + formUtileEquipe) * 10) / 10;
            actCible = Math.round((actCible + formCibleEquipe) * 10) / 10;

            let htmlListeAgents = '';
            detailsAgents.forEach(ag => {
                const agFait = ag.hRestantes === 0;
                htmlListeAgents += `
                    <div style="display: flex; justify-content: space-between; align-items: center; padding: 4px 8px; margin-top: 4px; background: ${agFait ? '#f1f5f9' : '#ffffff'}; border-left: 3px solid ${agFait ? '#22c55e' : '#f59e0b'}; border-radius: 4px; font-size: 0.82rem;">
                        <span style="color: #334155; font-weight: 500;">${escapeHtml(ag.nomPrenom)}</span>
                        <span style="color: ${agFait ? '#15803d' : '#b45309'}; font-weight: 600;">
                            ${agFait ? 'OK' : 'Reste ' + ag.hRestantes + ' h'} (${ag.hFaites}/${ag.quotaAgent}h)
                        </span>
                    </div>
                `;
            });

            htmlFormations += `
                <div style="background: ${aJour ? '#f0fdf4' : '#ffffff'}; border: 1px solid ${aJour ? '#bbf7d0' : '#cbd5e1'}; border-radius: 6px; padding: 10px 14px; margin-top: 8px;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                        <div>
                            <strong style="color: #1e293b; font-size: 0.95rem;">${escapeHtml(f.nom)}</strong>
                            <span style="font-size: 0.8rem; color: #64748b; margin-left: 6px;">(Cible Équipe : ${formCibleEquipe}h)</span>
                        </div>
                        <div style="font-weight: bold; color: ${aJour ? '#16a34a' : '#dc2626'}; font-size: 0.95rem;">
                            ${formUtileEquipe}h / ${formCibleEquipe}h
                        </div>
                    </div>
                    <div style="width: 100%; background: #e2e8f0; height: 6px; border-radius: 3px; overflow: hidden; margin-bottom: 8px;">
                        <div style="width: ${pctForm}%; background: ${aJour ? '#16a34a' : '#d97706'}; height: 100%;"></div>
                    </div>
                    <details style="margin-top: 6px; font-size: 0.85rem; color: #475569;">
                        <summary style="cursor: pointer; font-weight: 600; color: #0284c7;">
                            Détail par agent (${detailsAgents.length})
                        </summary>
                        <div style="margin-top: 6px;">
                            ${htmlListeAgents}
                        </div>
                    </details>
                </div>
            `;
        });

        if (htmlFormations === '') return;

        totalUtileGlobal = Math.round((totalUtileGlobal + actUtile) * 10) / 10;
        totalCibleGlobal = Math.round((totalCibleGlobal + actCible) * 10) / 10;

        if (estSpe) {
            totalSpeUtile = Math.round((totalSpeUtile + actUtile) * 10) / 10;
            totalSpeCible = Math.round((totalSpeCible + actCible) * 10) / 10;
        } else {
            totalSocleUtile = Math.round((totalSocleUtile + actUtile) * 10) / 10;
            totalSocleCible = Math.round((totalSocleCible + actCible) * 10) / 10;
        }

        const pctAct = actCible > 0 ? Math.min(100, Math.round((actUtile / actCible) * 100)) : 0;

        htmlContenu += `
            <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 6px; margin-bottom: 6px;">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                    <h3 style="margin: 0; color: #0f172a; font-size: 0.95rem;">📂 ${escapeHtml(act.nom)} ${estSpe ? '<span style="font-size: 0.75rem; background:#e0e7ff; color:#4338ca; padding: 2px 6px; border-radius:4px;">Spécialité</span>' : ''}</h3>
                    <span style="font-size: 0.85rem; font-weight: bold; color: ${pctAct >= 100 ? '#16a34a' : '#0284c7'};">${pctAct}% (${actUtile}h / ${actCible}h)</span>
                </div>
                ${htmlFormations}
            </div>
        `;
    });

    mettreAJourJauge('barre-equipe-global', 'txt-pct-equipe-global', 'txt-heures-equipe-global', totalUtileGlobal, totalCibleGlobal);
    mettreAJourJauge('barre-equipe-socle', 'txt-pct-equipe-socle', null, totalSocleUtile, totalSocleCible);
    mettreAJourJauge('barre-equipe-spe', 'txt-pct-equipe-spe', null, totalSpeUtile, totalSpeCible);

    if (conteneurModules) {
        conteneurModules.innerHTML = htmlContenu || `<div style="text-align:center; padding: 20px; color: #64748b;">Aucune formation socle ou spécialité pour cette équipe.</div>`;
    }
}

function mettreAJourJauge(idBarre, idTxtPct, idTxtHeures, fait, total) {
    const pct = total > 0 ? Math.min(100, Math.round((fait / total) * 100)) : 0;
    
    const faitPropre = Math.round((Number(fait) || 0) * 10) / 10;
    const totalPropre = Math.round((Number(total) || 0) * 10) / 10;

    const barre = document.getElementById(idBarre);
    const txtPct = document.getElementById(idTxtPct);
    const txtHeures = document.getElementById(idTxtHeures);

    if (barre) barre.style.width = `${pct}%`;
    if (txtPct) txtPct.textContent = `${pct}%`;
    if (txtHeures) txtHeures.textContent = `${faitPropre}h / ${totalPropre}h`;
}

window.addEventListener('click', function(event) {
    const modalHist = document.getElementById('modal-historique');
    const modalEq = document.getElementById('modal-equipe');
    const modalAg = document.getElementById('modal-agent');
    if (event.target === modalHist) fermerModalHistorique();
    if (event.target === modalEq) fermerModalEquipe();
    if (event.target === modalAg) fermerModalAgent();
});

// --- OUVERTURE / FERMETURE DE LA MODALE AGENT ---
function ouvrirModalAgent() {
    const modal = document.getElementById('modal-agent');
    const select = document.getElementById('modal-select-agent');
    if (!modal || !select) return;

    select.innerHTML = '<option value="">-- Choisir un agent --</option>';
    const agents = (tableauAgentsRH || []).slice().sort((a, b) => {
        const nomA = (a.nom || '').toUpperCase();
        const nomB = (b.nom || '').toUpperCase();
        return nomA.localeCompare(nomB, 'fr');
    });

    agents.forEach(a => {
        const mat = a.matricule || a.id || '';
        const nomPrenom = `${a.nom || ''} ${a.prenom || ''}`.trim();
        const eq = a.equipe || 'Sans équipe';
        const option = document.createElement('option');
        option.value = mat;
        option.textContent = `${nomPrenom} (${eq})`;
        select.appendChild(option);
    });

    modal.style.display = 'flex';
    genererFicheAgent();
}

function fermerModalAgent() {
    const modal = document.getElementById('modal-agent');
    if (modal) modal.style.display = 'none';
}

// --- GÉNÉRATION DYNAMIQUE DE LA FICHE AGENT ---
function genererFicheAgent() {
    const selectAgent = document.getElementById('modal-select-agent');
    const conteneurModules = document.getElementById('conteneur-modules-agent');
    const matriculeAgent = selectAgent ? selectAgent.value : '';

    const dateEd = document.getElementById('fiche-agent-date-edition');
    if (dateEd) dateEd.textContent = new Date().toLocaleDateString('fr-FR');

    if (!matriculeAgent) {
        const elNom = document.getElementById('fiche-agent-nom');
        const elInfos = document.getElementById('fiche-agent-infos');
        if (elNom) elNom.textContent = "FICHE INDIVIDUELLE FMA";
        if (elInfos) elInfos.textContent = "Sélectionnez un agent...";
        if (conteneurModules) conteneurModules.innerHTML = `<div style="text-align:center; padding: 20px; color: #64748b;">Veuillez sélectionner un agent dans la liste.</div>`;
        
        mettreAJourJauge('barre-agent-global', 'txt-pct-agent-global', 'txt-heures-agent-global', 0, 0);
        mettreAJourJauge('barre-agent-socle', 'txt-pct-agent-socle', null, 0, 0);
        mettreAJourJauge('barre-agent-spe', 'txt-pct-agent-spe', null, 0, 0);
        return;
    }

    const agent = (tableauAgentsRH || []).find(a => String(a.matricule || a.id || '') === String(matriculeAgent));
    if (!agent) return;

    const nomPrenom = `${agent.nom || ''} ${agent.prenom || ''}`.trim();
    const eq = agent.equipe || 'Sans équipe';
    const speListRaw = Array.isArray(agent.specialites) ? agent.specialites.join(', ') : String(agent.specialites || 'Aucune');

    const elNom = document.getElementById('fiche-agent-nom');
    const elInfos = document.getElementById('fiche-agent-infos');
    if (elNom) elNom.textContent = nomPrenom.toUpperCase();
    if (elInfos) elInfos.textContent = `Équipe : ${eq} | Spécialités : ${speListRaw}`;

    const catalogue = catalogueInitial || [];
    if (catalogue.length === 0) {
        if (conteneurModules) conteneurModules.innerHTML = `<div style="text-align:center; padding: 20px; color: #64748b;">Catalogue vide. Chargez d'abord FMPA-RH.xlsx.</div>`;
        return;
    }

    const epurer = (str) => String(str || '').toLowerCase().replace(/\([^)]*\)/g, '').replace(/[^a-z0-9]/g, '');

    const profilsAgent = new Set([
        ...extraireValeurs(agent.statut),
        ...extraireValeurs(agent.grade),
        ...extraireValeurs(agent.fonction),
        ...extraireValeurs(agent.specialites),
        ...extraireValeurs(agent.competences),
        ...extraireValeurs(agent.engagement),
        ...extraireValeurs(agent.regime)
    ]);

    const calculerDureesSaisie = (saisie) => {
        if (saisie.duree || saisie.Duree || saisie.heures || saisie.Heures) {
            return parseFloat(saisie.duree || saisie.Duree || saisie.heures || saisie.Heures || 0);
        }
        if (saisie.heureDebut && saisie.heureFin) {
            return calculerDureeEntreHeures(saisie.heureDebut, saisie.heureFin);
        }
        return 0;
    };

    const specAgentBrutes = (agent.specialites || []).map(s => String(s).trim().toUpperCase()).filter(Boolean);
    const specAgentBase = specAgentBrutes.map(s => s.replace(/\s*\d+$/, ""));

    const inputFiltre = document.getElementById('filter-module-agent');
    const termeFiltre = epurer(inputFiltre ? inputFiltre.value : '');

    const activitesMap = {};

    catalogue.forEach(item => {
        const nomActivite = item.activite || "Général";
        const nomFormation = item.libelle || item.fmpa || item.sequence || "Formation";
        const typeAct = String(item.type || '').toUpperCase();

        if (!activitesMap[nomActivite]) {
            activitesMap[nomActivite] = {
                nom: nomActivite,
                formations: [],
                type: typeAct
            };
        }

        activitesMap[nomActivite].formations.push({
            id: item.id || '',
            nom: nomFormation,
            quotaDefaut: parseFloat(item.quota || 0),
            modulations: item.modulations || [],
            type: typeAct,
            profils: item.profils || []
        });
    });

    let totalUtileGlobal = 0, totalCibleGlobal = 0;
    let totalSocleUtile = 0, totalSocleCible = 0;
    let totalSpeUtile = 0, totalSpeCible = 0;

    let htmlContenu = '';

    Object.values(activitesMap).forEach(act => {
        const estSocle = act.type.includes('SOCLE') || act.type.includes('COMMUN');
        const estSpe = act.type.includes('SPEC') || act.type.includes('SPÉCIALITÉ');

        let actUtile = 0, actCible = 0;
        let htmlFormations = '';

        act.formations.forEach(f => {
            const keyForm = epurer(f.nom);

            if (!estSocle) {
                const activiteF = (act.nom || "").trim().toUpperCase();
                const matchActivite = activiteF && specAgentBase.some(s => s === activiteF || activiteF.includes(s) || s.includes(activiteF));

                const profilsForm = [
                    ...(Array.isArray(f.profils) ? f.profils : []),
                    ...extraireValeurs(f.modulations?.map(m => m?.profil).filter(Boolean) || [])
                ].map(v => String(v).trim().toUpperCase());

                const matchProfil = profilsForm.some(p => specAgentBrutes.includes(p) || specAgentBase.includes(p));

                if (!matchActivite && !matchProfil) return;
            }

            if (termeFiltre && !epurer(act.nom).includes(termeFiltre) && !keyForm.includes(termeFiltre)) {
                return;
            }

            let quotaRequis = f.quotaDefaut;
            let estDispense = false;

            if (Array.isArray(f.modulations) && f.modulations.length > 0) {
                const matchMod = f.modulations.find(m => {
                    const profilMod = String(m.profil || "").trim().toUpperCase();
                    return profilsAgent.has(profilMod);
                });

                if (matchMod) {
                    if (matchMod.dispense === true || matchMod.quota === 0) {
                        estDispense = true;
                    } else {
                        quotaRequis = Number(matchMod.quota);
                    }
                }
            }

            if (estDispense || quotaRequis === 0) return;

            // À remplacer dans genererFicheAgent() :
let hFaites = 0;
if (Array.isArray(historiqueSaisiesFMPA)) {
    hFaites = historiqueSaisiesFMPA
        .filter(s => {
            const sMat = String(s.matricule || '').trim();
            const sForm = epurer(s.formation || '');
            // Correspondance stricte : soit le même ID, soit exactement le même libellé épuré
            return (sMat === String(matriculeAgent).trim()) && 
                   (sForm === keyForm || (f.id && String(s.formation).trim() === String(f.id).trim()));
        })
        .reduce((sum, s) => sum + calculerDureesSaisie(s), 0);
}

            hFaites = Math.round(hFaites * 10) / 10;
            quotaRequis = Math.round(quotaRequis * 10) / 10;

            const hUtiles = Math.min(hFaites, quotaRequis);
            const pctForm = quotaRequis > 0 ? Math.min(100, Math.round((hUtiles / quotaRequis) * 100)) : 100;
            const aJour = hFaites >= quotaRequis;

            actUtile = Math.round((actUtile + hUtiles) * 10) / 10;
            actCible = Math.round((actCible + quotaRequis) * 10) / 10;

            htmlFormations += `
                <div style="background: ${aJour ? '#f0fdf4' : '#ffffff'}; border: 1px solid ${aJour ? '#bbf7d0' : '#cbd5e1'}; border-radius: 6px; padding: 10px 14px; margin-top: 8px;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
                        <div>
                            <strong style="color: #1e293b; font-size: 0.95rem;">${escapeHtml(f.nom)}</strong>
                            <span style="font-size: 0.8rem; color: #64748b; margin-left: 6px;">(Objectif : ${quotaRequis}h)</span>
                        </div>
                        <div style="font-weight: bold; color: ${aJour ? '#16a34a' : '#dc2626'}; font-size: 0.95rem;">
                            ${hFaites}h / ${quotaRequis}h ${hFaites > quotaRequis ? `<span style="font-size:0.75rem; color:#64748b;">(dont ${quotaRequis}h utiles)</span>` : ''}
                        </div>
                    </div>
                    <div style="width: 100%; background: #e2e8f0; height: 6px; border-radius: 3px; overflow: hidden;">
                        <div style="width: ${pctForm}%; background: ${aJour ? '#16a34a' : '#d97706'}; height: 100%;"></div>
                    </div>
                </div>
            `;
        });

        if (htmlFormations === '') return;

        totalUtileGlobal = Math.round((totalUtileGlobal + actUtile) * 10) / 10;
        totalCibleGlobal = Math.round((totalCibleGlobal + actCible) * 10) / 10;

        if (estSpe) {
            totalSpeUtile = Math.round((totalSpeUtile + actUtile) * 10) / 10;
            totalSpeCible = Math.round((totalSpeCible + actCible) * 10) / 10;
        } else {
            totalSocleUtile = Math.round((totalSocleUtile + actUtile) * 10) / 10;
            totalSocleCible = Math.round((totalSocleCible + actCible) * 10) / 10;
        }

        const pctAct = actCible > 0 ? Math.min(100, Math.round((actUtile / actCible) * 100)) : 0;

        htmlContenu += `
            <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 6px; margin-bottom: 6px;">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                    <h3 style="margin: 0; color: #0f172a; font-size: 0.95rem;">📂 ${escapeHtml(act.nom)} ${estSpe ? '<span style="font-size: 0.75rem; background:#e0e7ff; color:#4338ca; padding: 2px 6px; border-radius:4px;">Spécialité</span>' : ''}</h3>
                    <span style="font-size: 0.85rem; font-weight: bold; color: ${pctAct >= 100 ? '#16a34a' : '#0284c7'};">${pctAct}% (${actUtile}h / ${actCible}h)</span>
                </div>
                ${htmlFormations}
            </div>
        `;
    });

    mettreAJourJauge('barre-agent-global', 'txt-pct-agent-global', 'txt-heures-agent-global', totalUtileGlobal, totalCibleGlobal);
    mettreAJourJauge('barre-agent-socle', 'txt-pct-agent-socle', null, totalSocleUtile, totalSocleCible);
    mettreAJourJauge('barre-agent-spe', 'txt-pct-agent-spe', null, totalSpeUtile, totalSpeCible);

    if (conteneurModules) {
        conteneurModules.innerHTML = htmlContenu || `<div style="text-align:center; padding: 20px; color: #64748b;">Aucune formation socle ou spécialité requise pour cet agent.</div>`;
    }
}

/**
 * Active ou désactive la visibilité des onglets cachés dans le fichier Excel
 */
function basculerVisibiliteOngletsAdmin() {
    if (!estAdminDeverrouille) {
        afficherStatut("🔒 Saisissez d'abord le code Administrateur valide.", true);
        return;
    }

    ongletsMasques = !ongletsMasques;

    const btn = document.getElementById("btn-toggle-onglets");
    if (btn) {
        btn.innerHTML = ongletsMasques ? "🫣 Onglets XL Cachés" : "👁️ Onglets XL Visibles";
        btn.style.color = ongletsMasques ? "blue" : "green";
    }

    if (classeurXLSX && classeurXLSX.Workbook && Array.isArray(classeurXLSX.Workbook.Sheets)) {
        classeurXLSX.Workbook.Sheets.forEach(sheet => {
            sheet.Hidden = (sheet.name === "Message Alerte") ? 0 : (ongletsMasques ? 2 : 0);
        });

        const indexMessageAlerte = classeurXLSX.Workbook.Sheets.findIndex(s => s.name === "Message Alerte");
        if (indexMessageAlerte !== -1) {
            classeurXLSX.Workbook.Views = classeurXLSX.Workbook.Views || [{}];
            classeurXLSX.Workbook.Views[0] = classeurXLSX.Workbook.Views[0] || {};
            classeurXLSX.Workbook.Views[0].activeTab = indexMessageAlerte;
        }

        afficherStatut(
            ongletsMasques 
                ? "🫣 Seul l'onglet 'Message Alerte' sera visible à l'ouverture d'Excel." 
                : "👁️ Tous les onglets sont maintenant démasqués pour Excel."
        );
    } else {
        afficherStatut("⚠️ Aucun fichier Excel chargé.", true);
    }
}


async function purgerHistoriqueCompletAdmin() {
    // 1. Vérification du déverrouillage Administrateur
    if (!estAdminDeverrouille) {
        if (typeof afficherStatut === "function") {
            afficherStatut("🔒 Saisissez d'abord le code Administrateur valide.", true);
        } else {
            alert("🔒 Saisissez d'abord le code Administrateur valide.");
        }
        return;
    }

    // 2. Vérification si l'historique contient des données
    if (!historiqueSaisiesFMPA || historiqueSaisiesFMPA.length === 0) {
        alert("L'historique est déjà complètement vide.");
        return;
    }

    // 3. Confirmation de sécurité (action irréversible)
    const nombreLignes = historiqueSaisiesFMPA.length;
    const confirmation = confirm(
        `⚠️ ACTION CRITIQUE ADMIN ⚠️\n\n` +
        `Vous allez SUPPRIMER DÉFINITIVEMENT l'ensemble des ${nombreLignes} saisie(s) de l'historique.\n\n` +
        `Cette opération va également réinitialiser les cumuls d'heures calculés pour les agents.\n\n` +
        `Êtes-vous absolument sûr de vouloir tout effacer ?`
    );

    if (!confirmation) return;

    // 4. Vidage des données en mémoire
    historiqueSaisiesFMPA = [];

    // Réinitialisation des cumuls par agent
    if (typeof cumulHeuresParAgent !== "undefined") {
        Object.keys(cumulHeuresParAgent).forEach(cle => delete cumulHeuresParAgent[cle]);
    }

    // 5. Reconstitution de la feuille Excel Historique et mise à jour de l'affichage
    reconstruireFeuilleHistorique();

    if (typeof afficherHistoriqueSaisies === "function") {
        afficherHistoriqueSaisies(); // Rafraîchit le tableau interne de la modale
    }

    filtrerEtAfficherTableau(); // Rafraîchit le tableau principal de l'application

    // 6. Sauvegarde dans le fichier FMPA-RH.xlsx si ouvert
    if (fichierHandleXLSX) {
        try {
            await enregistrerFichierXLSX();
            alert("✅ L'historique a été entièrement effacé et le fichier Excel sauvegardé.");
        } catch (err) {
            console.error(err);
            alert("⚠️ Historique effacé en mémoire, mais échec lors de l'écriture dans Excel :\n" + err.message);
        }
    } else {
        alert("✅ L'historique a été entièrement effacé de la mémoire.");
    }
}




// TIMER DE FERMETURE --- GESTION DE L'INACTIVITÉ ET RECHARGEMENT AUTOMATIQUE ---

// Durée d'inactivité avant rafraîchissement (5 minutes = 5 * 60 * 1000 ms)
const DELAI_INACTIVITE = 5 * 60 * 1000; 
let minuteurInactivite;

function reinitialiserMinuteur() {
    // Annule le compte à rebours précédent
    clearTimeout(minuteurInactivite);
    
    // Relance un nouveau compte à rebours
    minuteurInactivite = setTimeout(() => {
        console.log("⏱️ Session expirée suite à 5 min d'inactivité. Rechargement...");
        window.location.reload(); // Rafraîchit la page
    }, DELAI_INACTIVITE);
}

// Événements qui détectent que l'utilisateur est actif (avec { passive: true } pour la réactivité)
const evenementsUtilisateur = ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'];

evenementsUtilisateur.forEach(evenement => {
    window.addEventListener(evenement, reinitialiserMinuteur, { passive: true });
});

// Démarrage initial du minuteur dès le chargement du script
reinitialiserMinuteur();


// Fonction dédiée à la vérification souple des spécialités (ignore les numéros de niveau 1-2-3)
function estFormationRequiseSpe(agent, formationObj) {
    if (!agent || !formationObj) return false;

    // Récupération de la liste des spécialités de l'agent
    let listeSpeAgent = [];
    if (Array.isArray(agent.specialites)) {
        listeSpeAgent = agent.specialites;
    } else if (typeof agent.specialites === "string" && agent.specialites.trim() !== "") {
        listeSpeAgent = agent.specialites.split(",").map(s => s.trim());
    }

    if (listeSpeAgent.length === 0) return false;

    // Intitulé de la spécialité cherchée pour la formation
    const speCherchee = String(
        formationObj.fmpa || formationObj.specialite || formationObj.libelle || formationObj.id || ""
    ).trim().toLowerCase();

    if (!speCherchee) return false;

    // Extraction du radical (ex: "sav" depuis "sav 1" ou "sav_2")
    const racineCherchee = speCherchee.replace(/[\s\-_]*\d+$/, "").trim();

    return listeSpeAgent.some(speAgent => {
        const speAgentStr = String(speAgent).trim().toLowerCase();
        
        // 1. Correspondance exacte ou inclusion directe
        if (speAgentStr === speCherchee || speAgentStr.includes(speCherchee) || speCherchee.includes(speAgentStr)) {
            return true;
        }

        // 2. Extraction du radical de l'agent (ex: "sav" depuis "sav 2")
        const racineAgent = speAgentStr.replace(/[\s\-_]*\d+$/, "").trim();

        if (racineAgent && racineCherchee && (racineAgent === racineCherchee || racineCherchee.includes(racineAgent) || racineAgent.includes(racineCherchee))) {
            return true;
        }

        return false;
    });
}













function exporterSyntheseHeuresRestantesXLSX() {
    if (!tableauAgentsRH || !catalogueInitial) {
        alert("❌ Les données des agents ou du catalogue ne sont pas chargées.");
        return;
    }

    // 1. Séparation des thèmes du catalogue entre Socle Commun et Spécialités
    const themesSocle = catalogueInitial.filter(f => !f.type || !String(f.type).toLowerCase().includes("spé"));
    const themesSpecialite = catalogueInitial.filter(f => f.type && String(f.type).toLowerCase().includes("spé"));

    // 2. Construction de l'en-tête du tableau (Ligne 1)
    const enTete = ["Agents", "Équipe"];
    themesSocle.forEach(t => enTete.push(t.libelle || t.fmpa || t.id));
    themesSpecialite.forEach(t => enTete.push(t.libelle || t.fmpa || t.id));

    const donneesMatrice = [enTete];

    // 3. Remplissage des lignes par agent
    tableauAgentsRH.forEach(agent => {
        const nomComplet = `${agent.nom || ''} ${agent.prenom || ''}`.trim();
        const equipe = agent.equipe || agent.groupe || "";

        const ligneAgent = [nomComplet, equipe];

        // --- COLONNES SOCLE COMMUN ---
        themesSocle.forEach(formation => {
            const resteAFaire = calculerResteAFaireAgentAvecMetier(agent, formation);
            ligneAgent.push(formaterHeuresEnHHMM(resteAFaire));
        });

        // --- COLONNES SPÉCIALITÉ ---
        themesSpecialite.forEach(formation => {
            const resteAFaire = calculerResteAFaireAgentAvecMetier(agent, formation);
            ligneAgent.push(formaterHeuresEnHHMM(resteAFaire));
        });

        donneesMatrice.push(ligneAgent);
    });

    // 4. Génération et téléchargement du fichier Excel (.xlsx)
    if (typeof XLSX === "undefined") {
        alert("❌ La bibliothèque SheetJS (XLSX) n'est pas chargée.");
        return;
    }

    const ws = XLSX.utils.aoa_to_sheet(donneesMatrice);

    // Ajustement de la largeur des colonnes
    ws['!cols'] = enTete.map((h, i) => ({ wch: i === 0 ? 25 : Math.max(h.length + 3, 12) }));

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Synthèse Reste à Faire");

    const dateAujourdhui = new Date().toISOString().split('T')[0];
    XLSX.writeFile(wb, `Synthese_Reste_A_Faire_FMPA_${dateAujourdhui}.xlsx`);
}

// --- FONCTIONS DE CALCUL AVEC RÈGLES MÉTIER ---

function calculerResteAFaireAgentAvecMetier(agent, formation) {
    const estSpecialite = formation.type && String(formation.type).toLowerCase().includes("spé");

    // 1. VÉRIFICATION SPÉCIALITÉ
    if (estSpecialite) {
        let aLaSpecialite = false;
        if (typeof estFormationRequiseSpe === "function") {
            aLaSpecialite = estFormationRequiseSpe(agent, formation);
        } else if (Array.isArray(agent.specialites)) {
            const nomSpeFormation = (formation.fmpa || formation.specialite || formation.libelle || formation.id || "").toLowerCase();
            aLaSpecialite = agent.specialites.some(spe => nomSpeFormation.includes(String(spe).toLowerCase()));
        }

        // Si l'agent n'a pas la spécialité, il ne doit rien faire
        if (!aLaSpecialite) return 0;
    }

    // 2. DÉTERMINATION DU QUOTA REQUIS POUR L'AGENT (AVEC MODULATIONS)
    let quotaRequisAgent = parseFloat(formation.quota) || 0;
    const engagementAgent = String(agent.engagement || "").trim().toLowerCase();

    if (Array.isArray(formation.modulations)) {
        // Recherche si une modulation spécifique s'applique à cet engagement
        const modApplicable = formation.modulations.find(mod => {
            const profilMod = String(mod.profil || mod.engagement || "").trim().toLowerCase();
            return engagementAgent === profilMod || engagementAgent.includes(profilMod) || profilMod.includes(engagementAgent);
        });

        if (modApplicable) {
            if (modApplicable.dispense === true) return 0;
            if (typeof modApplicable.quota !== "undefined") {
                quotaRequisAgent = parseFloat(modApplicable.quota);
            }
        }
    } else if (typeof formation.modulations === "string" && formation.modulations.includes(":")) {
        const parties = formation.modulations.split(":");
        const engagementsPart = parties[0].trim();
        const quotaModule = parseFloat(parties[1].trim());

        const listeEngagements = engagementsPart.split(",").map(i => i.trim().toLowerCase());
        if (listeEngagements.some(disp => engagementAgent.includes(disp) || disp.includes(engagementAgent))) {
            if (quotaModule === 0) return 0;
            quotaRequisAgent = quotaModule;
        }
    }

    // 3. VÉRIFICATION AUTRES DISPENSES
    if (typeof verifierDispense === "function" && verifierDispense(agent, formation)) {
        return 0;
    }

    // Si le quota requis est 0 (dispense)
    if (quotaRequisAgent <= 0) return 0;

    // 4. CALCUL DU CUMUL EFFECTUÉ
    // Recherche de toutes les clés d'heures possibles (id, fmpa, libellé)
    let cumulEffectue = 0;
    if (typeof cumulHeuresParAgent !== "undefined" && cumulHeuresParAgent[agent.id]) {
        const cumulsAgent = cumulHeuresParAgent[agent.id];
        
        cumulEffectue = cumulsAgent[formation.id] 
            || (formation.fmpa && cumulsAgent[formation.fmpa]) 
            || (formation.libelle && cumulsAgent[formation.libelle]) 
            || 0;
    }

    // 5. CALCUL DU RELIQUAT RÉEL
    const reste = quotaRequisAgent - cumulEffectue;
    return reste > 0 ? reste : 0;
}

function formaterHeuresEnHHMM(heuresDecimales) {
    if (!heuresDecimales || heuresDecimales <= 0) return "00h00";

    const heures = Math.floor(heuresDecimales);
    const minutes = Math.round((heuresDecimales - heures) * 60);

    const hStr = String(heures).padStart(2, '0');
    const mStr = String(minutes).padStart(2, '0');

    return `${hStr}h${mStr}`;
}
