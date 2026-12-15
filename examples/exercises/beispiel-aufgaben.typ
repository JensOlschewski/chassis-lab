// Ltex:language=de-DE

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
  [`bodies.B3_Wheel.points.RM.position.z`],

  [Sturz (Camber)],
  [`characteristics.toecamber.l_camber`],
  [`bodies.B3_Wheel.points.RM.position.z`],
)

#block(inset: (left: 1em))[
  Hinweis: Radhub am Radmittelpunkt (Z-Position des Radmittelpunkts `RM`).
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
Alternativ setze in der json `primary_bushings` und `secondary_bushings`bei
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

Erstelle einen neuen Plot mit der Kraft eingeleiteten Kraft und dem Spur und
Sturzwinkel:

- x: `drives.force_torque.ForceLeftWheelpatch.linear.y`
- y: `characteristics.toecamber.l_toe`
- y: `characteristics.toecamber.l_camber`

Exportiere beide wieder als PNG (`1c-toe.png`, `1c-camber.png`).

= Aufgabe 2: Optimierung der MLTA Kinematik

Ausgehend von der bestehenden MLTA-Kinematik soll ein neues Kinematikkonzept
entwickelt werden. Die Optimierung wird über eine Problemfile (`problem.toml`),
das Modelle, Designvariablen, Signale, Zielfunktionen und Nebenbedingungen
enthält, definiert.

Folgende Optimierungsproblem ist gegeben:

#underline[*Designvariablen und Bauraum (Constraints)*]

#table(
  columns: (auto, auto, auto, auto, 1fr),
  align: (left, center, center, center, left),
  table.header[*Hardpoint*][*X [mm]*][*Y [mm]*][*Z [mm]*][*Randbedingung*],
  [L], [3900 … 4000], [−550 … −470], [400 … 450], [Bauraumquader],
  [U], [4650 … 4750], [−600 … −520], [530 … 600], [Bauraumquader],
  [RL ],
  [4100 … 4400],
  [−700 … −500],
  [200 … 350],
  [Grobe Box, zusätzlich Volumen `rl-volume.hmascii`],

  [SC], [4450 … 4550], [fix], [500 … 600], [nur X und Z variabel],
)


#underline[*Zielgrößen (Objectives)*]

#table(
  columns: (auto, auto, auto, 1fr),
  align: (left, center, center, left),
  table.header[*Größe*][*Min*][*Max*][*Auswertung*],
  [Spurgradient (deg/mm) ],
  [0.005],
  [0.01],
  [Steigung Spur über Radhub, Konstruktionslage],

  [Sturzgradient (deg/mm) ],
  [-0.05],
  [-0.03],
  [Steigung Sturz über Radhub, Konstruktionslage],

  [Schrägfederungswinkel], [10°], [15°], [Konstruktionslage, PWT],
  [Bremsstützwinkel], [20°], [30°], [Konstruktionslage, PWT],
)

== 2a) Auswertung des Ist-Designs

Zuerst wird das Problemfile aufgebaut und das Ist-Design per `Dry Run`
ausgewertet (nur Startdesign, keine Optimierung).

Lade dazu das Problemfile in der App oder passe es manuell an.

=== 1. Modelle

Spur, Sturz, Schrägfederungs- und Bremsstützwinkel erfordern gleich- und
wechselseitigen Radhub. Beide Modelle aus Aufgabe 1a/1b werden wie folgt im
Problemfile definiert:

```toml
[models]
pwt = "model-pwt.json"
owt = "model-owt.json"
```

In der App wie folgt:

#figure(image("assets/2a-model-definition.png", width: 80%))

=== 2. Hardpoints als Designvariablen

In #underline[*beiden*] Modellen müssen die zu optimierenden Hardpoints durch
Variablen ersetzt werden (App: `Model Details`, anschließend speichern). Es wird
nur die in Fahrtrichtung linke Seite definiert, die rechte wird gespiegelt.

```json
"Hardpoints": {
    "U":  ["HP_U_X", "HP_U_Y", "HP_U_Z"],
    "L":  ["HP_L_X", "HP_L_Y", "HP_L_Z"],
    "RL": ["HP_RL_X", "HP_RL_Y", "HP_RL_Z"],
    "SC": ["HP_SC_X", 0.0, "HP_SC_Z"],
    ...
}
```
In der App entsprechend:

#figure(image("assets/2a-model-adjustment.png", width: 80%))

#underline[Wichtig nach Anpassungen muss das Modelfile gespeichert werden, sonst
  werden die Änderungen nicht übernommen]

=== 3. Grenzen der Designvariablen

Die Grenzen spannen je Hardpoint einen Quader auf, in dem sich dieser bewegen
darf. Sie ergeben sich aus den Angaben von oben:


```toml
[design]
HP_L_X  = [3900, 4000]
HP_L_Y  = [-550, -470]
HP_L_Z  = [400, 450]
HP_RL_X = [4100, 4400]
HP_RL_Y = [-700, -500]
HP_RL_Z = [200, 350]
HP_U_X  = [4650, 4750]
HP_U_Y  = [-600, -520]
HP_U_Z  = [530, 600]
HP_SC_X = [4450, 4550]
HP_SC_Z = [500, 600]
```
In der App entsprechend:

#figure(image("assets/2a-design-variables.png", width: 80%))

=== 4. Signale

Signale sind selbst definierte Größen die aus den Modellergebnissen berechnet
werden. Die Hilfe (?) liefert eine Übersicht der verfügbaren mathematischen
Funktionen um signale zu definieren. Die funktionen sind dabei entsprechend den
Matlab funktionen definiert, so dass die Matlab-Hilfe hier weiterhilft #link(
  "https://de.mathworks.com/help/matlab",
).

Als Radhub dient die Z-Position des Radmittelpunkts `RM`(Die Gradienten sind die
Steigung von Spur bzw. Sturz über dem Radhub, ausgewertet in Konstruktionslage.
Schrägfederungs- und Bremsstützwinkel folgen aus der Radträgerbewegung.

```toml
[signals]
# Radhub
z_pwt      = "pwt.bodies.B3_Wheel.points.RM.position.z"
z_owt      = "owt.bodies.B3_Wheel.points.RM.position.z"

# Spur- und Sturzgradienten (s.a. https://www.mathworks.com/help/matlab/ref/gradient.html)
toe_grad_owt    = "gradient(owt.characteristics.toecamber.l_toe)   ./ gradient(z_owt)"
camber_grad_owt = "gradient(owt.characteristics.toecamber.l_camber) ./ gradient(z_owt)"

# Geschwindigkeit des Radmittelpunkts (für Schrägfederungs- und Bremsstützwinkel)
v_wc       = "pwt.characteristics.wheel_velocities.l_wc"

# Abstandsvektor von Radmitte zu Radaufstandspunkt
r_wcwp     = "pwt.characteristics.wheel_points.l_wp - pwt.characteristics.wheel_points.l_wc"

# Berechnung der projizierten Geschwindigkeit des Radaufstandspunkts
omega_wca  = "pwt.bodies.B2_Wheelcarrier.velocity.angular"
v_wp_proj  = "cross(omega_wca, r_wcwp) + v_wc"

epsilon     = "rad2deg(atan(v_wc.x ./ v_wc.z))"           # Schrägfederungswinkel
epsilon_ast = "rad2deg(atan(v_wp_proj.x ./ v_wp_proj.z))" # Bremsstützwinkel

# Index zur bestimmung der Konstruktionslage (Signalmitte bei Sinusbewegung)
mid_idx    = "round(numel(z_pwt)/2)"
```


In der App entsprechend:

#figure(image("assets/2a-signals.png", width: 80%))

=== 5. Objectives

Objectives werden minimiert (fmincon). Zum Maximieren entsprechend negativen
Wert. Ist ein Wert im Startdesign ca. 0, muss `scale` gesetzt werden, da
ansonsten Gefahr von nulldivision.


```toml
[objectives.toe_grad_owt_design]
value = "-toe_grad_owt(mid_idx)"

[objectives.camber_grad_owt_design]
value = "camber_grad_owt(mid_idx)"

[objectives.epsilon_ast_design]
value = "-epsilon_ast(mid_idx)"

[objectives.epsilon_design]
value = "-epsilon(mid_idx)"
```



=== 6. Dry Run

Starte den `Dry Run` am Ist-Design:

#figure(image("assets/2a-dry-run.png", width: 40%))

oder per Kommandozeile:

```bash
clab optimize problem.toml --design design.toml --dry-run
```


Die Ergebnisse werden modellweise unter View Result angezeigt:

#figure(image("assets/2a-view-results.png", width: 40%))

Dort können die Signale aus dem Problemfile wiederverwendet oder neue definiert
werden.

Die Eingangsbewegung ist ein Sinus. Die Geschwindigkeit in z-Richtung ist v_z =
dot(z). An den Maxima und Minima von z gilt v_z = 0. Dadurch werden die
Gleichungen für die Winkel und die Gradienten singulär:

$
  epsilon = arctan(v_(w c,x) / v_(w c,z)) quad quad epsilon^* = arctan(v_(w p,x) / v_(w p,z))
$

Aus dem Signal und der Schrittweite ergibt sich:

- omega t = pi / 2 → t = 7,5 "s" → Sample 76
- omega t = 3 pi / 2 → t = 22,5 "s" → Sample 226

Gültiger Bereich: Samples 77…225 → epsilon(77:225)

Der Radhub wird ebenfalls als relativer Radhub dargestellt, daraus folgt:

#figure(image("assets/2a-inspect.png", width: 80%))

== 2b) Optimierung des Designs

Ziel: Spur- Sturzwinkelgradienten und Schrägfederung- und Bremsstützwinkel
maximieren inerhalb der festgelegten Grenzen aus der Aufgabenstellung.

=== 1. Definition der Constraints

Die oben definierten Grenzen werden als Constraints eingetragen.

Der RL-Punkt muss in der Konstruktionslage im Bauraum (`rl-volume`) liegen. RL
und Volumen sind radträgerfest. Daher genügt die Prüfung in der
Konstruktionslage (`mid_idx`).

`inside(...)` liefert die Tiefe in mm unter der Volumenoberfläche (positiv =
innen). Wird eine Zeitreihe übergeben, liefert `inside` den kleinsten Wert über
alle Zeitschritte.

```toml
[volumes]
rl_volume = "../mlta-example/rl-volume.hmascii"

[constraints]
min_epsilon     = "epsilon(mid_idx) >= 10"
max_epsilon     = "epsilon(mid_idx) <= 15"
min_epsilon_ast = "epsilon_ast(mid_idx) >= 20"
max_epsilon_ast = "epsilon_ast(mid_idx) <= 30"
min_toe_grad    = "toe_grad_owt(mid_idx) >= 0.005"
max_toe_grad    = "toe_grad_owt(mid_idx) <= 0.01"
min_camber_grad = "camber_grad_owt(mid_idx) >= -0.05"
max_camber_grad = "camber_grad_owt(mid_idx) <= -0.03"
inside_rl       = "inside(rl_volume, pwt.bodies.B1_Link.points.RL.position(mid_idx)) >= 0"
```


=== 2. Ergebnisse des Ist-Designs

Führe nochmals die Auswertung des Ist-Design durch (Dry-Run) um zu prüfen ob
alle Werte innerhalb der Constraints liegen.

#table(
  columns: (auto, auto, auto, auto),
  table.header[*Constraint*][*Ist*][*Grenze*][*Status*],
  [Spurgradient], [0,0061], [0,005 … 0,01], [erfüllt],
  [Sturzgradient], [−0,0394], [−0,05 … −0,03], [erfüllt],
  [Schrägfederungswinkel $epsilon$], [10,8°], [10° … 15°], [erfüllt, knapp],
  [Bremsstützwinkel $epsilon^*$], [28,4°], [20° … 30°], [erfüllt],
  [Bauraum RL], [+25,6 mm], [≥ 0 mm], [erfüllt],
)

Das Ist-Design erfüllt alle Constraints. Keine Grenze ist aktiv. Der
Schrägfederungswinkel liegt nahe an der unteren Grenze.

=== 3. Optimierung

Starte die Optimierung ab dem Ist-Design:

```bash
clab optimize problem.toml --design 2-design.json --json
```

Oder in der App über Optimize

Werte anschließend das Optimierte Design aus und vergleiche es mit dem
Ist-Design.
