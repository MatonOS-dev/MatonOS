package org.matonos.clock

import android.app.*
import android.content.*
import android.media.*
import android.os.*
import android.util.Log
import android.view.Gravity
import android.view.WindowManager
import android.widget.*

class AlarmActivity : Activity() {
  private var ringtone: Ringtone? = null
  private var alarmId = ""
  override fun onCreate(state: Bundle?) {
    super.onCreate(state)
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
    alarmId = intent.getStringExtra("id") ?: "unknown"
    try {
      val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM) ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
      ringtone = RingtoneManager.getRingtone(this, uri)?.apply { audioAttributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build(); isLooping = true; play() }
      val layout = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; setPadding(40, 40, 40, 40) }
      layout.addView(TextView(this).apply { text = intent.getStringExtra("label") ?: "Alarm"; textSize = 32f; gravity = Gravity.CENTER })
      layout.addView(Button(this).apply { text = "Dismiss"; setOnClickListener { finishAlarm() } })
      layout.addView(Button(this).apply { text = "Snooze 10 min"; setOnClickListener { snooze() } })
      setContentView(layout)
    } catch (e: Exception) { Log.e("MatonAlarm", "failed starting alarm UI id=$alarmId", e); finish() }
  }
  private fun snooze() {
    try {
      val pi = PendingIntent.getBroadcast(this, ("snooze:$alarmId").hashCode(), Intent(this, AlarmReceiver::class.java).putExtra("id", "snooze:$alarmId").putExtra("label", intent.getStringExtra("label") ?: "Alarm"), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      getSystemService(AlarmManager::class.java).setAlarmClock(AlarmManager.AlarmClockInfo(System.currentTimeMillis() + 600_000L, pi), pi)
      finishAlarm()
    } catch (e: Exception) { Log.e("MatonAlarm", "failed to snooze id=$alarmId", e); finishAlarm() }
  }
  private fun finishAlarm() {
    ringtone?.stop()
    getSystemService(NotificationManager::class.java).cancel(alarmId.hashCode())
    finish()
  }
  override fun onDestroy() { ringtone?.stop(); ringtone = null; super.onDestroy() }
}
