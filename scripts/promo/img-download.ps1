# Download UI showcase (1600x900).
$c = New-Ctx 1600 900; $bmp = $c[0]; $g = $c[1]
Draw-Backdrop $g 1600 900
# card + shadow
$sh = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(40, 40, 20, 30))
Fill-Rounded $g 434 144 760 640 28 $sh
$card = [System.Drawing.SolidBrush]::new($WHITE)
Fill-Rounded $g 420 130 760 640 28 $card
# URL pill
$pill = [System.Drawing.SolidBrush]::new($TRACK)
Fill-Rounded $g 460 180 680 76 38 $pill
$gt = [System.Drawing.SolidBrush]::new($GREYTXT)
Draw-Text $g 'Paste a YouTube link...' (New-Font 30 $false) $gt 492 200
$pb = [System.Drawing.SolidBrush]::new($PINK)
$g.FillEllipse($pb, 1078, 192, 52, 52)
$tri = [System.Drawing.PointF[]]@(
  [System.Drawing.PointF]::new(1096, 204),
  [System.Drawing.PointF]::new(1096, 232),
  [System.Drawing.PointF]::new(1120, 218)
)
$wb = [System.Drawing.SolidBrush]::new($WHITE)
$g.FillPolygon($wb, $tri)
# MP3 / MP4 segment
Fill-Rounded $g 460 300 150 64 32 $pb
Draw-TextC $g 'MP3' (New-Font 34 $true) $wb 535 332
$pill2 = [System.Drawing.SolidBrush]::new($TRACK)
Fill-Rounded $g 626 300 150 64 32 $pill2
$ik = [System.Drawing.SolidBrush]::new($INK)
Draw-TextC $g 'MP4' (New-Font 34 $true) $ik 701 332
# bitrate chips
$xs = 460
foreach ($t in @('128', '192', '256', '320')) {
  if ($t -eq '192') { Fill-Rounded $g $xs 410 96 56 28 $pb; Draw-TextC $g $t (New-Font 30 $true) $wb ([float]($xs + 48)) 438 }
  else { Fill-Rounded $g $xs 410 96 56 28 $pill2; Draw-TextC $g $t (New-Font 30 $false) $ik ([float]($xs + 48)) 438 }
  $xs += 112
}
# download button
$btn = New-Linear 460 520 1140 608 $PINK (C 255 143 181)
Fill-Rounded $g 460 520 680 88 44 $btn; $btn.Dispose()
Draw-TextC $g 'Download MP3 - 192 kbps' (New-Font 36 $true) $wb 800 564
# progress
Fill-Rounded $g 460 650 680 14 7 $pill2
Fill-Rounded $g 460 650 442 14 7 $pb
# decor
$n1 = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(150, 255, 255, 255))
$n2 = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(120, 255, 107, 157))
Draw-Note $g 250 260 56 $n1
Draw-Note $g 1360 620 64 $n2
Draw-Sparkle $g 1320 220 28 $n1
Draw-Sparkle $g 280 660 22 $n2
Save-Png $bmp $g 'download-ui.png'
