# Trimmer showcase (1600x900) — mirrors the real trim editor UI.
$c = New-Ctx 1600 900; $bmp = $c[0]; $g = $c[1]
Draw-Backdrop $g 1600 900
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$rick = [System.Drawing.Image]::FromFile((Join-Path $root 'assets\store\rick-ref.jpg'))
$sh = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(40, 40, 20, 30))
Fill-Rounded $g 194 74 1240 760 28 $sh
$card = [System.Drawing.SolidBrush]::new($WHITE)
Fill-Rounded $g 180 60 1240 760 28 $card
Draw-CoverRounded $g $rick 220 100 1160 520 16
$rick.Dispose()
# timeline: pill viewport with chapters, ticks, selection, handles, playhead
$vx = 220; $vy = 660; $vw = 1160; $vh = 36
$vp = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255, 241, 239, 239))
Fill-Rounded $g $vx $vy $vw $vh 18 $vp
$vpen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(255, 226, 214, 220), 1)
Pen-Rounded $g $vx $vy $vw $vh 18 $vpen; $vpen.Dispose()
$tx = $vx + 4; $tw = $vw - 8; $ty = $vy + 1; $th = $vh - 2
$bounds = @(0.0, 0.28, 0.55, 0.82, 1.0)
for ($i = 0; $i -lt 4; $i++) {
  $x0 = $tx + [int]($tw * $bounds[$i]); $x1 = $tx + [int]($tw * $bounds[$i + 1])
  $cb = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255, 255, 240, 244))
  if ($i % 2 -eq 1) { $cb = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255, 250, 232, 238)) }
  $g.FillRectangle($cb, [float]$x0, [float]$ty, [float]($x1 - $x0), [float]$th)
  $cb.Dispose()
  if ($i -lt 3) {
    $dv = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(255, 149, 131, 140), 2)
    $g.DrawLine($dv, [float]$x1, [float]$ty, [float]$x1, [float]($ty + $th)); $dv.Dispose()
  }
}
foreach ($t in @(0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9)) {
  $tp = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(255, 219, 211, 215), 1)
  $xx = $tx + [int]($tw * $t)
  $g.DrawLine($tp, [float]$xx, [float]$ty, [float]$xx, [float]($ty + $th)); $tp.Dispose()
}
$sx0 = $tx + [int]($tw * 0.30); $sx1 = $tx + [int]($tw * 0.72)
$sb = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255, 245, 199, 214))
$g.FillRectangle($sb, [float]$sx0, [float]$ty, [float]($sx1 - $sx0), [float]$th)
$sb.Dispose()
$ph = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(255, 125, 90, 105), 2)
$phx = $tx + [int]($tw * 0.36)
$g.DrawLine($ph, [float]$phx, [float]$ty, [float]$phx, [float]($ty + $th)); $ph.Dispose()
$hb = [System.Drawing.SolidBrush]::new($PINK)
$hpen = [System.Drawing.Pen]::new($WHITE, 2)
foreach ($hx in @($sx0, $sx1)) {
  $g.FillEllipse($hb, [float]($hx - 7), [float]($vy + $vh / 2 - 7), 14, 14)
  $g.DrawEllipse($hpen, [float]($hx - 7), [float]($vy + $vh / 2 - 7), 14, 14)
}
# nums row: From / To inputs, loop button, selected length
$mut = [System.Drawing.SolidBrush]::new($MUTED)
$f16 = New-Font 20 $false
$inp = [System.Drawing.SolidBrush]::new($WHITE)
$ipen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(255, 225, 215, 220), 1)
$ny = 726
Draw-Text $g 'From' $f16 $mut 224 ([float]($ny + 10))
Fill-Rounded $g 282 $ny 96 40 10 $inp; Pen-Rounded $g 282 $ny 96 40 10 $ipen
Draw-TextC $g '0:12' $f16 $mut 330 ([float]($ny + 20))
Draw-Text $g 'To' $f16 $mut 402 ([float]($ny + 10))
Fill-Rounded $g 440 $ny 96 40 10 $inp; Pen-Rounded $g 440 $ny 96 40 10 $ipen
Draw-TextC $g '0:31' $f16 $mut 488 ([float]($ny + 20))
Fill-Rounded $g 560 $ny 40 40 10 $inp; Pen-Rounded $g 560 $ny 40 40 10 $ipen
$lp = [System.Drawing.Pen]::new($PINK, 3)
$g.DrawArc($lp, 570, 736, 20, 20, 40, 280)
$tri = [System.Drawing.PointF[]]@([System.Drawing.PointF]::new(586, 730), [System.Drawing.PointF]::new(596, 742), [System.Drawing.PointF]::new(580, 746))
$fb = [System.Drawing.SolidBrush]::new($PINK)
$g.FillPolygon($fb, $tri)
$lp.Dispose(); $fb.Dispose()
Draw-TextC $g '0:19 selected' $f16 $mut 1290 ([float]($ny + 20))
$bc = [System.Drawing.SolidBrush]::new($INK)
Draw-TextC $g 'Trim clips - keep only the good part' (New-Font 34 $true) $bc 800 858
Save-Png $bmp $g 'trimmer.png'
