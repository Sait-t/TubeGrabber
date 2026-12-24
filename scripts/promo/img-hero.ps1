# Hero banner (1920x1080).
$c = New-Ctx 1920 1080; $bmp = $c[0]; $g = $c[1]
Draw-Backdrop $g 1920 1080
# icon tile
$tile = New-Linear 170 300 490 620 $PINK $BLUE
Fill-Rounded $g 170 300 320 320 70 $tile; $tile.Dispose()
$clip = RoundedPath 170 300 320 320 70
$g.SetClip($clip)
$hi = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(60, 255, 255, 255))
$g.FillEllipse($hi, 120, 180, 420, 260)
$g.ResetClip(); $hi.Dispose(); $clip.Dispose()
$wb = [System.Drawing.SolidBrush]::new($WHITE)
Draw-Note $g 330 480 110 $wb
# title + tagline
$b1 = [System.Drawing.SolidBrush]::new($INK)
Draw-Text $g 'TubeGrab' (New-Font 128 $true) $b1 560 320
$b2 = [System.Drawing.SolidBrush]::new($MUTED)
Draw-Text $g 'YouTube to MP3 / MP4 - cute, fast, free.' (New-Font 46 $false) $b2 566 500
# chips
$fc = New-Font 34 $true
$bc = [System.Drawing.SolidBrush]::new($PINKDEEP)
$pen = [System.Drawing.Pen]::new($PINK, 3)
$bw = [System.Drawing.SolidBrush]::new($WHITE)
$x = 566; $y = 600
foreach ($t in @('128-320 kbps', '240p to 4K', 'Trim + Queue', '13 Themes')) {
  $sz = $g.MeasureString($t, $fc)
  $w = [int]$sz.Width + 56
  Fill-Rounded $g $x $y $w 72 36 $bw
  Pen-Rounded $g $x $y $w 72 36 $pen
  Draw-TextC $g $t $fc $bc ([float]($x + $w / 2)) ([float]($y + 36))
  $x += $w + 24
}
# repo line
$b3 = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(150, 74, 43, 59))
Draw-Text $g 'github.com/Sait-t/TubeGrabber' (New-Font 30 $false) $b3 566 740
# floating decor
$n1 = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(150, 255, 255, 255))
$n2 = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(110, 255, 107, 157))
$n3 = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(130, 126, 200, 227))
Draw-Note $g 1560 300 64 $n1
Draw-Note $g 1720 560 48 $n2
Draw-Note $g 1400 780 56 $n3
Draw-Sparkle $g 1300 180 30 $n1
Draw-Sparkle $g 1660 860 24 $n2
Save-Png $bmp $g 'hero.png'
