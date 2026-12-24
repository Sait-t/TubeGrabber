# Trimmer showcase (1600x900) with the real Rick Astley thumbnail.
$c = New-Ctx 1600 900; $bmp = $c[0]; $g = $c[1]
Draw-Backdrop $g 1600 900
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$rick = [System.Drawing.Image]::FromFile((Join-Path $root 'assets\store\rick-ref.jpg'))
# card + shadow
$sh = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(40, 40, 20, 30))
Fill-Rounded $g 194 54 1240 780 28 $sh
$card = [System.Drawing.SolidBrush]::new($WHITE)
Fill-Rounded $g 180 40 1240 780 28 $card
# title bar dots + label
foreach ($col in @((C 255 138 138), (C 255 211 107), (C 143 232 155))) {
  $b = [System.Drawing.SolidBrush]::new($col)
  $g.FillEllipse($b, 216, 72, 18, 18); $b.Dispose()
}
$bt = [System.Drawing.SolidBrush]::new($INK)
Draw-Text $g 'Trim clip' (New-Font 30 $true) $bt 300 64
# video frame
Draw-CoverRounded $g $rick 220 130 1160 560 16
$rick.Dispose()
# timeline
$tb = [System.Drawing.SolidBrush]::new($TRACK)
Fill-Rounded $g 240 740 1120 14 7 $tb
$selX = 240 + [int](1120 * 0.30); $selW = [int](1120 * 0.42)
$sb = [System.Drawing.SolidBrush]::new($PINK)
Fill-Rounded $g $selX 736 $selW 22 11 $sb
$hb = [System.Drawing.SolidBrush]::new($WHITE)
$hpen = [System.Drawing.Pen]::new($PINK, 5)
foreach ($hx in @($selX, ($selX + $selW))) {
  $g.FillEllipse($hb, [float]($hx - 17), 730, 34, 34)
  $g.DrawEllipse($hpen, [float]($hx - 17), 730, 34, 34)
}
$lbl = [System.Drawing.SolidBrush]::new($GREYTXT)
$f24 = New-Font 24 $false
Draw-Text $g '0:12' $f24 $lbl ([float]($selX - 26)) 776
Draw-Text $g '0:31' $f24 $lbl ([float]($selX + $selW - 12)) 776
# scissors glyph (two rings + crossed blades)
$sp = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(160, 74, 43, 59), 4)
$g.DrawEllipse($sp, [float]($selX - 64), 700, 18, 18)
$g.DrawEllipse($sp, [float]($selX - 46), 712, 18, 18)
$g.DrawLine($sp, [float]($selX - 50), 716, [float]($selX - 18), 748)
$g.DrawLine($sp, [float]($selX - 34), 706, [float]($selX - 16), 746)
# caption
$bc = [System.Drawing.SolidBrush]::new($INK)
Draw-TextC $g 'Trim clips - keep only the good part' (New-Font 34 $true) $bc 800 858
Save-Png $bmp $g 'trimmer.png'
