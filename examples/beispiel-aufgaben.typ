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

= ChassisLab – Beispielaufgabe: Lösen und Optimieren des MLTA Modells

- Modell: MLTA-Hinterachse, `examples/mlta-example/model.json`.
- Ziel: *Modell ändern → lösen → auswerten → exportieren* kennenlernen.

== Aufgabe 1: Benutzung des Solvers

=== 1a) Paralleler Radhub (Parallel Wheel Travel, Ausgangskonfiguration)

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

=== 1b) Wechselseitiger Radhub (Opposite Wheel Travel)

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

=== 1c) Elastizitäten und Seitenkraft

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
