# Square store logo (1024x1024).
$c = New-Ctx 1024 1024; $bmp = $c[0]; $g = $c[1]
$bg = New-Linear 0 0 0 1024 (C 255 236 244) (C 255 214 228)
$g.FillRectangle($bg, 0, 0, 1024, 1024); $bg.Dispose()
$tile = New-Linear 172 172 852 852 $PINK $BLUE
Fill-Rounded $g 172 172 680 680 150 $tile; $tile.Dispose()
# glossy highlight clipped to the tile
$clip = RoundedPath 172 172 680 680 150
$g.SetClip($clip)
$hi = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(64, 255, 255, 255))
$g.FillEllipse($hi, 40, -300, 940, 620)
$g.ResetClip(); $hi.Dispose(); $clip.Dispose()
$wb = [System.Drawing.SolidBrush]::new($WHITE)
Draw-Note $g 512 580 200 $wb
Draw-Sparkle $g 760 300 46 $wb
Draw-Sparkle $g 280 660 34 $wb
Draw-Sparkle $g 700 700 26 $wb
$wb.Dispose()
Save-Png $bmp $g 'logo-square.png'
