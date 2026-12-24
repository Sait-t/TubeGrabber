# Icon concept test: a hand grabs the download button.
# Hand enters from bottom-left heading bottom-right; thumb points to the upper-left.
$c = New-Ctx 1024 1024; $bmp = $c[0]; $g = $c[1]
$bg = New-Linear 0 0 0 1024 (C 255 236 244) (C 255 214 228)
$g.FillRectangle($bg, 0, 0, 1024, 1024); $bg.Dispose()

function Draw-Grip($g, $tileA, $tileB, $arrow) {
  $tile = New-Linear 112 112 912 912 $tileA $tileB
  Fill-Rounded $g 112 112 800 800 180 $tile; $tile.Dispose()
  $clip = RoundedPath 112 112 800 800 180
  $g.SetClip($clip)
  $white = [System.Drawing.SolidBrush]::new($WHITE)
  # forearm: bottom-left -> bottom-right
  $arm = [System.Drawing.Pen]::new($WHITE, 170)
  $arm.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $arm.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $g.DrawLine($arm, 150, 1010, 420, 780)
  # palm
  $g.FillEllipse($white, 320, 620, 260, 210)
  # thumb pointing to the upper-left corner
  $th = [System.Drawing.Pen]::new($WHITE, 70)
  $th.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $th.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $g.DrawLine($th, 380, 660, 268, 470)
  # download button: white disc + arrow
  $g.FillEllipse($white, 430, 330, 300, 300)
  $pb = [System.Drawing.SolidBrush]::new($arrow)
  $g.FillRectangle($pb, 556, 396, 48, 100)
  $tri = [System.Drawing.PointF[]]@([System.Drawing.PointF]::new(520, 486), [System.Drawing.PointF]::new(640, 486), [System.Drawing.PointF]::new(580, 566))
  $g.FillPolygon($pb, $tri)
  # fingers wrapping the disc from the left/bottom
  $fg = [System.Drawing.Pen]::new($WHITE, 62)
  $fg.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $fg.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  foreach ($y in @(545, 600, 655)) { $g.DrawLine($fg, 380, [float]$y, 650, [float]($y - 18)) }
  $g.ResetClip()
  $arm.Dispose(); $th.Dispose(); $fg.Dispose(); $white.Dispose(); $pb.Dispose(); $clip.Dispose()
}

Draw-Grip $g $PINK $BLUE $PINKDEEP
Save-Png $bmp $g 'icon-test-a.png'

$c = New-Ctx 1024 1024; $bmp = $c[0]; $g = $c[1]
$bg = New-Linear 0 0 0 1024 (C 255 236 244) (C 255 214 228)
$g.FillRectangle($bg, 0, 0, 1024, 1024); $bg.Dispose()
Draw-Grip $g (C 224 68 124) (C 255 107 157) $PINKDEEP
Save-Png $bmp $g 'icon-test-b.png'
