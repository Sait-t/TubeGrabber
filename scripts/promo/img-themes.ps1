# Theme picker showcase (1600x900).
$c = New-Ctx 1600 900; $bmp = $c[0]; $g = $c[1]
Draw-Backdrop $g 1600 900
$inkBrush = [System.Drawing.SolidBrush]::new($INK)
$mutedBrush = [System.Drawing.SolidBrush]::new($MUTED)
Draw-TextC $g '13 themes' (New-Font 64 $true) $inkBrush 800 90
Draw-TextC $g 'pick your flavor' (New-Font 32 $false) $mutedBrush 800 150
$themes = @(
  @{ Name = 'Bubblegum'; Card = $WHITE;    Head = $PINK;                 Line = $PINKSOFT; Note = $PINK },
  @{ Name = 'Terminal';  Card = (C 16 20 16); Head = (C 30 42 30);      Line = (C 46 180 94); Note = (C 46 230 94) },
  @{ Name = 'Paper';     Card = (C 246 239 223); Head = (C 217 201 168); Line = (C 201 184 150); Note = (C 160 140 100) },
  @{ Name = 'Mint';      Card = (C 228 247 238); Head = (C 111 214 168); Line = (C 191 233 214); Note = (C 60 170 130) }
)
$x = 110
foreach ($t in $themes) {
  $sh = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(36, 40, 20, 30))
  Fill-Rounded $g ([float]($x + 10)) 240 300 420 28 $sh; $sh.Dispose()
  $cb = [System.Drawing.SolidBrush]::new($t.Card)
  Fill-Rounded $g $x 230 300 420 24 $cb; $cb.Dispose()
  # header band clipped to the card
  $clip = RoundedPath $x 230 300 420 24
  $g.SetClip($clip)
  $hb = [System.Drawing.SolidBrush]::new($t.Head)
  $g.FillRectangle($hb, $x, 230, 300, 64)
  $g.ResetClip(); $hb.Dispose(); $clip.Dispose()
  foreach ($d in @(0, 1, 2)) {
    $db = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(220, 255, 255, 255))
    if ($t.Name -eq 'Terminal' -or $t.Name -eq 'Mint') { $db = [System.Drawing.SolidBrush]::new($t.Line) }
    $g.FillEllipse($db, [float]($x + 24 + $d * 26), 250, 14, 14)
    $db.Dispose()
  }
  # body lines
  $ys = @(330, 372, 414)
  $ws = @(220, 180, 200)
  for ($i = 0; $i -lt 3; $i++) {
    $lb = [System.Drawing.SolidBrush]::new($t.Line)
    Fill-Rounded $g ([float]($x + 40)) ([float]$ys[$i]) ([float]$ws[$i]) 18 9 $lb; $lb.Dispose()
  }
  $nb = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(120, $t.Note.R, $t.Note.G, $t.Note.B))
  Draw-Note $g ([float]($x + 150)) 560 64 $nb; $nb.Dispose()
  $lb2 = [System.Drawing.SolidBrush]::new($INK)
  Draw-TextC $g $t.Name (New-Font 30 $true) $lb2 ([float]($x + 150)) 690
  $x += 360
}
Save-Png $bmp $g 'themes.png'
