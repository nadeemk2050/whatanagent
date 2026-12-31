package com.whatanagent.myprocloud.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.whatanagent.myprocloud.R
import com.whatanagent.myprocloud.ui.theme.LocalMpcPalette
import com.whatanagent.myprocloud.util.FileHelpers

@Composable
fun PinLockScreen(
    expectedHash: String,
    onUnlocked: () -> Unit
) {
    val p = LocalMpcPalette.current
    var pin by remember { mutableStateOf("") }
    var wrong by remember { mutableStateOf(false) }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(p.bg)
            .padding(24.dp),
        contentAlignment = Alignment.Center
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .widthIn(max = 340.dp)
                .clip(RoundedCornerShape(20.dp))
                .background(p.panel)
                .border(1.dp, p.border, RoundedCornerShape(20.dp))
                .padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Image(
                painter = painterResource(id = R.drawable.myprocloud_logo),
                contentDescription = "myProCloud",
                contentScale = ContentScale.Crop,
                modifier = Modifier
                    .size(60.dp)
                    .clip(RoundedCornerShape(15.dp))
            )
            Spacer(Modifier.height(12.dp))
            Text("🔒 myProCloud Locked", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = p.text)
            Text("Enter your App Lock PIN", fontSize = 13.sp, color = p.muted)
            Spacer(Modifier.height(16.dp))

            OutlinedTextField(
                value = pin,
                onValueChange = { if (it.length <= 6) { pin = it; wrong = false } },
                singleLine = true,
                visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                textStyle = LocalTextStyle.current.copy(textAlign = TextAlign.Center, fontSize = 22.sp, letterSpacing = 8.sp),
                placeholder = { Text("••••", textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth()) },
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp)
            )

            if (wrong) {
                Spacer(Modifier.height(8.dp))
                Text("Wrong PIN. Try again.", color = p.red, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
            }

            Spacer(Modifier.height(16.dp))
            Button(
                onClick = {
                    if (FileHelpers.sha256("mpc-pin:$pin") == expectedHash) {
                        onUnlocked()
                    } else {
                        wrong = true
                        pin = ""
                    }
                },
                enabled = pin.length >= 4,
                colors = ButtonDefaults.buttonColors(containerColor = p.accentBtn),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth().height(46.dp)
            ) {
                Text("Unlock", fontWeight = FontWeight.Bold)
            }
        }
    }
}
