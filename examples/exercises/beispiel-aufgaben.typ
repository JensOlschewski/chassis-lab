#set document(title: "ChassisLab – Beispielaufgabe")
#set page(paper: "a4", margin: 2cm, numbering: "1")
#set text(lang: "de", size: 10.5pt)
#set heading(numbering: none)
#show raw.where(block: true): block.with(
  fill: luma(240),
  inset: 8pt,
  radius: 3pt,
  width: 100%,
)

= Aufgabe 1: Benutzung des Solvers

== 1a) Paralleler Radhub (Parallel Wheel Travel, Ausgangskonfiguration)

Löse das MLTA-Modell in der vorliegenden Konfiguration und speichere das
Ergebnis in einem neuen Ordner `results/1a-pwt.json`.


Alternativ über die Kommandozeile:

```bash
clab solve examples/mlta-example/model.json \
    --json results/1a-pwt.json
```

Öffne die Lösung in der App im Bereich _Inspect_ und plotte die Ergebnisse:

#table(
  columns: (auto, 1fr, 1fr),
  align: (left, left, left),
  table.header[*Plot*][*x-Achse*][*y-Achse*],
  [Spur (Toe)],
  [`characteristics.toecamber.l_toe`],
  [`bodies.B3_Wheel.points.rm3.position.z`],

  [Sturz (Camber)],
  [`characteristics.toecamber.l_camber`],
  [`bodies.B3_Wheel.points.rm3.position.z`],
)

#block(inset: (left: 1em))[
  Hinweis: Radhub am Radmittelpunkt (Z-Position des Radmittelpunkts `rm3`).
]

Exportiere beide Plots als *PNG* und die Plotdaten als *CSV* (Export-Button am
Plot). Verwende sprechende Dateinamen, z. B. `1a-toe.png`, `1a-toe.csv`,
`1a-camber.png`, `1a-camber.csv`.

== 1b) Wechselseitiger Radhub (Opposite Wheel Travel)

Ändere das Modell so, dass statt gleichsinnigem Hub (PWT) *gegensinniger Hub*
(OWT) berechnet wird. Kopiere dazu zuerst das Modell, das Original bleibt
unverändert:

Im Abschnitt `drives.relonomic_drives` fahren beide Plattformen mit dem gleichen
Signal `sin(2*pi*1/30*TIME)*100`. Erzeuge eine Phasenverschiebung an einem
Signal von 180 Grad für wechselseitigen Radhub:

```json
"Displacement Left Platform":  { "signal": ["~", "~", "sin(pi+2*pi*1/30*TIME)*100", "~", "~", "~"], ... },
"Displacement Right Platform": { "signal": ["~", "~", "sin(2*pi*1/30*TIME)*100", "~", "~", "~"], ... }
```

Löse das geändert Modell und speichere die Ergebnisse in `results/1b-owt.json`:

Füge im Inspect Panel das Ergebnis vom wechseleitigen Radhub dem ersten Ergebnis
hinzu. Exportiere die Plots erneut als PNG und CSV (`1b-toe.png`, `1b-toe.csv`,
`1b-camber.png`, `1b-camber.csv`).

*Frage:* Worin unterscheiden sich PWT und OWT bei Spur und Sturz? Woher kommen
die Unterschiede?

== 1c) Elastizitäten und Seitenkraft

Aktiviere die Elastizitäten indem alle Gummilager aktiviert werden. Präge auf
beide Radaufstandspunkte eine Seitenkraft auf. Berücksichtige zusätzlich ein
Reifennachlaufmoment mit einem Reifennachlauf von 30 mm.

Kopiere wieder ein neues Modell `model-compliance.json`.

*1. Elastizitäten einschalten.* Aktiviere alle Lagerelatizitäten in der App.
Alternativ setze in der json `primary_bushings` (und `secondary_bushings`) bei
allen Lagern `"active": 1`.

*2. Radhub abschalten.* Die Plattformen bewegen sich nicht (Konstruktionslage),
also setze

```json
"Displacement Left Platform":  { "signal": ["~", "~", "0*TIME", "~", "~", "~"], ... },
"Displacement Right Platform": { "signal": ["~", "~", "0*TIME", "~", "~", "~"], ... }
```

*3. Seitenkraft aufbringen.* Setze `Force Left Wheelpatch` und
`Force Right Wheelpatch` . Die sechs Einträge im Signal sind
$[F_x, F_y, F_z, M_x, M_y, M_z]$. Die Kräfte sollen in die selbe Richtung zeigen
(inphase) z. B.:

```json
"Force Left Wheelpatch": { "signal": ["~", "~", "sin(2*pi*1/30*TIME)*10000", "~", "~", "sin(2*pi*1/30*TIME)*10000*30"], },
"Force Right Wheelpatch": { "signal": ["~", "~", "sin(2*pi*1/30*TIME)*10000", "~", "~", "sin(2*pi*1/30*TIME)*10000*30"], }
```

Löse das angepasste Modell in der App oder der Kommandozeile:
```bash
clab solve examples/mlta-example/model-compliance.json \
    --json results/1c-compliance.json
```

Erstelle einen neuen Plot mit der Zeit(axis) auf der *x-Achse*:

- y: `characteristics.toecamber.l_toe`
- y: `characteristics.toecamber.l_camber`

Exportiere beide wieder als PNG (`1c-toe.png`, `1c-camber.png`).

= Aufgabe 2: Optimierung der MLTA Kinematik

Was soll in dieser Aufgaben gemacht werden?

Es soll ausgehend von der bestehenden MLTA-Kinematik ein neues Kinematik konzept
entwickelt werden.

Dabei sollen folgende Randbedigungen eingehalten werden:

=== Contraints

- L-Lagerpunkt lb ub Volumen vorgeben
- RL bestehendes Volumen nutzen
- U lb ub Volumen vorgeben

=== Ojectives

- Spurgradient
- Sturzgradient
- Schrägfederungswinkel
- Bremsstützwinkel

=== Designvariablen
- U Lagerpunkte
- SC, da sich Spur und Sturzgradienten ändern
- RL
- L


== 2a) Auswertung des Ist-Designs

Was ist der aktuelle Stand, dazu soll erstmal Problem file definieren Dazu wird
im ersten schritt definiert welche Modelle mit in die optimierung einfließen
sollen. Da hier Spur und Sturzkinematik aber auch Schrägederungfswinkel ujnd
Bremsstützwinkel betrachtet werden sollen, müssen sowohl gleichseiter wie
wechselseitiger Radhub in die Optimierung einbezogen werden. Dazu können die
beiden Modelle aus Aufgabe 1a und 1b entsprechend definiert werden:

```toml
[models]
pwt = "model-pwt.json"
owt = "model-owt.json"
```

In der App

Bild
// /Users/jens/projects/chassis-lab/examples/exercises/model-definition-2a.png

In beiden Modellen müssen die entsprechenden Hardpoints als Designvariablen
definiert sein. Es dabei immer die in Fahrtrichtung linke Fahrzeugseite
definmiert die rechte wird entspreechend gespiegelt.

```json
    "Hardpoints": {
        "U": ["HP_U_X", "HP_U_Y", "HP_U_Z"],
        "L": ["HP_L_X", "HP_L_Y", "HP_L_Z"],
        "RU": [4297.39, -644.54, 578.95],
        "RUi": [4297.39, -606.67, 578.95],
        "RUo": [4297.39, -682.41, 578.95],
        "RL": ["HP_RL_X", "HP_RL_Y", "HP_RL_Z"],
        "SL": [4307.1, -488.57, 338.14],
        "SU": [4312.84, -488.64, 524.19],
        "BU": [4243.57, -552.47, 930.07],
        "BL": [4236.64, -560.85, 825.33],
        "DL": [4210.0, -593.0, 420.0],
        "DU": [4245.0, -551.39, 957.6],
        "SC": ["HP_SC_X", "HP_SC_Y", "HP_SC_Z"],
        "QT": [4523.84, -575.0, 531.14],
        "RM": [4283.01, -735.91, 476.96],
        "RA": [4283.01, -739.1, 190.98],
        "RN": [4282.61, -835.9, 478.08],
        "P": [4283.01, -739.1, 150]
    },
```

In der App müssen die Modelfiles unter `Model Details` angepasst werden.
entspprechend angepasst und gespeichert werden.

// /Users/jens/projects/chassis-lab/examples/exercises/model-adjustments-2a.png

Design varialen müssen ebenfalls in dem Problemfile definiert werden. Die
unteren und oberen Grenzen erzeugen somit einen Volumenquader in dem sich der
Hardpoint bewegen darf.

Für den Hardpoint L ergibt ergeben entsprechend dem vorgeben Volumen von oben
Die Greznen von RL können relativ groß gewählt werden, da sich durch die
spezielle Volumenbedingung die in in einem späteren Schritt definiert wird
eingeschränkt wird. Die Grenzen für den Hardpoint U sollen selbständig anhand
des definiereten Volumens festgelegt werden.

Die Position des Schubmittelpunktes SC richtet sich ebenfalls nach den gegeben
Randbedingungen.


```toml
[design]
HP_L_X = [3900, 4000]
HP_L_Y = [-530, -480]
HP_L_Z = [400, 450]
HP_RL_X = [4256.4, 4296.4]
HP_RL_Y = [-618.85, -578.85]
HP_RL_Z = [276.38, 316.38]
HP_U_X = [lb_x, ub_x]
HP_U_Y = [lb_y, ub_y]
HP_U_Z = [lb_z, ub_z]
HP_SC_X = [3800, 3980]
HP_SC_Z = [400, 450]
```

Hier noch signals beschreiben
Objectives

Dann Dry-Run

Und Constraints


Anschließend kann ein `Dry Run` durchgeführt werden.

, um die aktuellen Spur- und Sturzgradienten zu

