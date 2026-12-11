# AttendSure Scripts - Macasandig NHS (DepEd Region X) Filipino Dataset Seeder
# File: D:\AttendSure\scripts\seed_deped_region_x_data.py

"""
Populates the live PostgreSQL database with realistic 2020s Filipino testing data
tailored for Macasandig National High School (DepEd School ID 315410,
Upper Tibasak, Macasandig, Cagayan de Oro City, South District, Region X - Northern Mindanao):
- Grade 7 to Grade 12 (1 section per grade level = 6 sections total)
- Junior High School (Grades 7-10) & Senior High School (Grades 11-12: Academic - GAS & TVL)
- Exactly 40 active enrolled students per section (240 students total, 20M/20F per section)
- Realistic Filipino school leaders, teachers, advisers, subjects, and conflict-free schedules
- Real local JPEG portrait images saved to backend/media/teachers/ and backend/media/students/
- Recent 5-weekday student attendance & teacher DTR records for live reports
"""

from datetime import date, datetime, time, timedelta
import hashlib
import os
from pathlib import Path
import random
import sys

SCRIPTS_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPTS_DIR))
from _bootstrap import setup_django

setup_django()

from django.conf import settings
from django.contrib.auth.models import User
from django.core.cache import cache
from django.db import transaction
from django.utils import timezone
from PIL import Image, ImageDraw, ImageFont

from apps.accounts.models import Department, PositionTitle, TeacherProfile, UserProfile
from apps.attendance.models import ClassAttendance, DailyAttendance
from apps.campus.models import CampusBoundary, TeacherDailyAttendance
from apps.school.models import (
    AdministrativeDivision,
    Building,
    ClassPeriod,
    GradeLevel,
    Room,
    SchoolSettings,
    SchoolYear,
    Section,
    Subject,
    expand_schedule_days,
)
from apps.students.models import AddressLocation, Enrollment, Student


RNG = random.Random(20261129)

# 2020s Filipino student given names (PSA popular Philippine given names)
BOY_FIRST_NAMES = [
    "Nathaniel", "Ezekiel", "Zian", "Liam", "Jacob", "Gabriel", "Mateo", "Lucas",
    "Ethan", "Miguel", "Elijah", "Caleb", "Sebastian", "Noah", "Kyle", "Adrian",
    "Rafael", "Marcus", "Joshua", "Daniel", "Christian", "Andrei", "Justine", "Kurt",
    "Vince", "Carl", "Kenji", "Zyron", "Kian", "Xander", "Jared", "Gian",
    "Paolo", "Enzo", "Renz", "Yuan", "Dylan", "Brent", "Tristan", "Gavin",
    "Sean", "Ivan", "Nico", "Brix", "Jayden", "Lance", "Dominic", "Marco",
    "Aaron", "Angelo", "Alden", "Kiel", "Mico", "Jiro", "Cedrick", "Arvin",
    "Aldrin", "Renzo", "Cyrus", "Zion", "Matteo", "Jace", "Joaquin", "Santino",
]

GIRL_FIRST_NAMES = [
    "Althea", "Mikayla", "Samantha", "Princess", "Chloe", "Rhian", "Andrea", "Sofia",
    "Athena", "Heart", "Jasmine", "Bea", "Clarisse", "Khloe", "Kyla", "Ysabelle",
    "Reign", "Cassandra", "Ashley", "Nicole", "Angela", "Sophia", "Hannah", "Gabrielle",
    "Mikaela", "Cheska", "Camille", "Bianca", "Pauline", "Angel", "Shaina", "Trisha",
    "Danica", "Precious", "Kaye", "Keisha", "Lyka", "Lianne", "Janella", "Maxine",
    "Francine", "Kyline", "Alexa", "Aubrey", "Trixie", "Daniella", "Marielle", "Rianne",
    "Zia", "Ayesha", "Celine", "Jannah", "Krisha", "Louise", "Meagan", "Nadine",
    "Pia", "Queenie", "Raiza", "Tricia", "Brianna", "Kendra", "Sabrina", "Yanna",
]

FATHER_FIRST_NAMES = [
    "Roberto", "Eduardo", "Danilo", "Fernando", "Ricardo", "Rolando", "Ernesto", "Arturo",
    "Ramon", "Reynaldo", "Edgardo", "Rodolfo", "Victor", "Wilfredo", "Nestor", "Alfredo",
    "Orlando", "Romeo", "Armando", "Renato", "Alberto", "Mario", "Benito", "Cesar",
    "Rogelio", "Jaime", "Noel", "Joel", "Ariel", "Dante", "Edwin", "Ronald",
]

MOTHER_FIRST_NAMES = [
    "Marites", "Lorna", "Teresita", "Evelyn", "Rosario", "Erlinda", "Nora", "Rowena",
    "Marilyn", "Josephine", "Corazon", "Gemma", "Analyn", "Maricel", "Imelda", "Jocelyn",
    "Lilibeth", "Melanie", "Grace", "Liza", "Mylene", "Arlene", "Susan", "Vilma",
    "Remedios", "Gloria", "Nenita", "Zenaida", "Myrna", "Alma", "Chona", "Rhea",
]

# Authentic Philippine & Northern Mindanao (Region X / Cagayan de Oro) surnames
FILIPINO_SURNAMES = [
    "Dela Cruz", "Santos", "Reyes", "Bautista", "Mendoza", "Villanueva", "Ramos", "Aquino",
    "Castro", "Rivera", "Gonzales", "Garcia", "Fernandez", "Flores", "Torres", "Navarro",
    "Mercado", "Soriano", "Velasco", "Morales", "Ocampo", "Salvador", "Tolentino", "Lim",
    "Tan", "Chavez", "Pascual", "Valdez", "Macaraeg", "Panganiban", "Caballes", "Dalisay",
    "Magbanua", "Abad", "Enriquez", "Salazar", "Sarmiento", "Evangelista", "De Leon", "Manalo",
    "Pangilinan", "Acuna", "Baculio", "Cagampang", "Dagondon", "Emano", "Galarrita", "Halibas",
    "Ilagan", "Jamisola", "Lagrada", "Maagad", "Neri", "Oco", "Pacana", "Quijano",
    "Roa", "Salcedo", "Tagupa", "Uy", "Velez", "Wabe", "Ybanez", "Zamora",
    "Balaba", "Casino", "Dacumos", "Escobal", "Fajardo", "Gementiza", "Hermoso", "Ibanez",
    "Jalalon", "Labis", "Madrono", "Nacalaban", "Padla", "Querubin", "Sabio", "Villamor",
]

# Weighted toward Macasandig & neighboring Cagayan de Oro South District barangays
MACASANDIG_CDO_BARANGAYS = [
    "Macasandig",
    "Macasandig",
    "Macasandig",
    "Macasandig",
    "Nazareth",
    "Nazareth",
    "Camaman-an",
    "Indahag",
    "Carmen",
    "Balulang",
    "Consolacion",
    "Lapasan",
    "Puntod",
    "Kauswagan",
]

MACASANDIG_STREETS = [
    "Upper Tibasak Road",
    "Lower Tibasak Road",
    "Biasong Street",
    "Tomas Saco Street",
    "15th Street, Nazareth",
    "Cala-Cala, Macasandig",
    "Taguanao Road, Macasandig",
    "Julio Pacana Street",
    "Hayes Street Extension",
    "Corrales Avenue",
    "J.R. Borja Extension",
    "Purok 2 Upper Macasandig",
    "Purok 4 Lower Macasandig",
    "Purok 6 Indahag Highway",
    "Vamenta Boulevard",
]

MOTHER_TONGUES = ["Cebuano", "Cebuano", "Cebuano", "Cebuano", "Tagalog", "Hiligaynon", "Higaonon"]
ETHNIC_GROUPS = ["Bisaya / Cebuano", "Bisaya / Cebuano", "Bisaya / Cebuano", "Tagalog", "Higaonon", "Ilonggo"]
RELIGIONS = [
    "Roman Catholic",
    "Roman Catholic",
    "Roman Catholic",
    "Iglesia ni Cristo",
    "Seventh-day Adventist",
    "Born Again Christian",
    "Islam",
    "Aglipayan",
]
MOBILE_PREFIXES = ["0917", "0918", "0919", "0926", "0927", "0935", "0956", "0966", "0977", "0995"]

AVATAR_PALETTES = [
    ((14, 116, 144), (224, 242, 254), (3, 105, 161)),
    ((0, 75, 135), (219, 234, 254), (30, 64, 175)),
    ((5, 150, 105), (209, 250, 229), (4, 120, 87)),
    ((124, 58, 237), (237, 233, 254), (91, 33, 182)),
    ((180, 83, 9), (254, 243, 199), (146, 64, 14)),
    ((190, 24, 93), (252, 231, 243), (157, 23, 77)),
    ((15, 118, 110), (204, 251, 241), (17, 94, 89)),
    ((67, 56, 202), (224, 231, 255), (55, 48, 163)),
]


def _load_font(size: int):
    for candidate in (
        r"C:\Windows\Fonts\segoeuib.ttf",
        r"C:\Windows\Fonts\arialbd.ttf",
        r"C:\Windows\Fonts\calibrib.ttf",
    ):
        if os.path.exists(candidate):
            try:
                return ImageFont.truetype(candidate, size)
            except OSError:
                pass
    return ImageFont.load_default()


FONT_INITIALS = _load_font(52)
FONT_TAG = _load_font(16)


def generate_portrait_avatar(rel_subdir: str, key: str, full_name: str, badge_text: str) -> str:
    """Create a crisp local JPEG portrait badge inside backend/media/<rel_subdir>/."""
    digest = hashlib.sha256(f"{rel_subdir}:{key}".encode("utf-8")).hexdigest()[:14]
    filename = f"{rel_subdir.rstrip('/')}/{digest}.jpg"
    full_path = Path(settings.MEDIA_ROOT) / filename
    full_path.parent.mkdir(parents=True, exist_ok=True)
    if full_path.exists() and full_path.stat().st_size > 800:
        return filename

    palette_idx = int(digest[:4], 16) % len(AVATAR_PALETTES)
    primary, bg, accent = AVATAR_PALETTES[palette_idx]

    size = 200
    img = Image.new("RGB", (size, size), bg)
    draw = ImageDraw.Draw(img)

    draw.rectangle([0, 0, size, 32], fill=primary)
    draw.ellipse([62, 46, 138, 122], fill=accent)
    draw.pieslice([28, 128, 172, 246], start=180, end=360, fill=primary)
    draw.polygon([(82, 134), (100, 158), (118, 134)], fill=(255, 255, 255))

    parts = [p for p in full_name.replace(",", " ").split() if p]
    if len(parts) >= 2:
        initials = (parts[0][0] + parts[-1][0]).upper()
    elif parts:
        initials = parts[0][:2].upper()
    else:
        initials = "AS"

    bbox = draw.textbbox((0, 0), initials, font=FONT_INITIALS)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    draw.text(((size - tw) / 2, 82 - th / 2 - 4), initials, fill=(255, 255, 255), font=FONT_INITIALS)

    tag = badge_text[:18].upper()
    tbbox = draw.textbbox((0, 0), tag, font=FONT_TAG)
    ttw, tth = tbbox[2] - tbbox[0], tbbox[3] - tbbox[1]
    draw.text(((size - ttw) / 2, (32 - tth) / 2 - 1), tag, fill=(255, 255, 255), font=FONT_TAG)

    img.save(full_path, format="JPEG", quality=88, optimize=True)
    return filename


def generate_phone(seed_num: int) -> str:
    prefix = MOBILE_PREFIXES[seed_num % len(MOBILE_PREFIXES)]
    tail = 1000000 + ((seed_num * 7919 + 104729) % 8999999)
    return f"{prefix}{tail:07d}"


def build_section_plan():
    """
    Macasandig National High School (DepEd School ID 315410, Region X - CDO South District):
    1 section per year level from Grade 7 to Grade 12 (6 sections total, 40 students each).
    Grades 11-12 reflect Macasandig NHS's real SHS tracks (Academic - GAS / ABM & TVL).
    """
    return [
        {
            "grade_num": 7,
            "name": "Newton",
            "room": "Room 101 - Newton",
            "building": "Main Wing",
            "adviser_username": "assantos",
            "curriculum_type": "JHS",
            "shs_track": "",
            "shs_strand_or_cluster": "",
            "track_strand": "Junior High School (General)",
            "term_semester": "FULL_YEAR",
        },
        {
            "grade_num": 8,
            "name": "Rizal",
            "room": "Room 102 - Rizal",
            "building": "Main Wing",
            "adviser_username": "asvillanueva",
            "curriculum_type": "JHS",
            "shs_track": "",
            "shs_strand_or_cluster": "",
            "track_strand": "Junior High School (General)",
            "term_semester": "FULL_YEAR",
        },
        {
            "grade_num": 9,
            "name": "Luna",
            "room": "Room 201 - Luna",
            "building": "Main Wing",
            "adviser_username": "ascagampang",
            "curriculum_type": "JHS",
            "shs_track": "",
            "shs_strand_or_cluster": "",
            "track_strand": "Junior High School (General)",
            "term_semester": "FULL_YEAR",
        },
        {
            "grade_num": 10,
            "name": "Curie",
            "room": "Room 202 - Curie",
            "building": "Main Wing",
            "adviser_username": "asalvarez",
            "curriculum_type": "JHS",
            "shs_track": "",
            "shs_strand_or_cluster": "",
            "track_strand": "Junior High School (General)",
            "term_semester": "FULL_YEAR",
        },
        {
            "grade_num": 11,
            "name": "GAS - Mabini",
            "room": "Room 301 - SHS Academic Room",
            "building": "Senior High Building",
            "adviser_username": "asneri",
            "curriculum_type": "SHS_STRENGTHENED",
            "shs_track": "Academic",
            "shs_strand_or_cluster": "GAS (General Academic Strand)",
            "track_strand": "Academic - GAS",
            "term_semester": "FIRST_SEM",
        },
        {
            "grade_num": 12,
            "name": "TVL - Jacinto",
            "room": "Room 302 - SHS TVL Workshop",
            "building": "Senior High Building",
            "adviser_username": "asroa",
            "curriculum_type": "SHS_STRENGTHENED",
            "shs_track": "TVL",
            "shs_strand_or_cluster": "TVL - Home Economics & ICT",
            "track_strand": "TVL - HE / ICT",
            "term_semester": "FIRST_SEM",
        },
    ]


@transaction.atomic
def run_seed() -> None:
    print("Seeding Macasandig National High School (DepEd Region X - 315410) dataset...")

    # 1. Active School Year & Official Macasandig NHS School Settings
    active_sy, _ = SchoolYear.objects.get_or_create(
        name="2026-2027",
        defaults={
            "start_date": date(2026, 6, 15),
            "baseline_cutoff_date": date(2026, 7, 15),
            "end_date": date(2027, 4, 16),
            "is_active": True,
        },
    )
    if not active_sy.is_active:
        active_sy.is_active = True
        active_sy.save()

    div_ref, _ = AdministrativeDivision.objects.get_or_create(
        region="Region X — Northern Mindanao",
        division="Cagayan de Oro City",
        district="South District",
    )

    boundary, _ = CampusBoundary.objects.get_or_create(
        campus_name="Macasandig National High School",
        defaults={
            "center_latitude": "8.463900",
            "center_longitude": "124.645800",
            "radius_meters": 160,
            "loafing_grace_minutes": 10,
            "duty_start_time": time(7, 30),
            "duty_end_time": time(17, 0),
            "is_active": True,
        },
    )
    active_boundary = CampusBoundary.objects.filter(is_active=True).first() or boundary

    # 2. Departments & Positions
    dept_specs = [
        ("ADMIN", "Administration"),
        ("STEM", "Mathematics & Science"),
        ("SCI", "Science & Research"),
        ("ENG", "English & Communication"),
        ("FIL", "Filipino & Araling Panlipunan"),
        ("ICT", "TLE & TVL"),
        ("ABM", "Senior High School - Academic & TVL"),
        ("MAPEH", "MAPEH & Values Education"),
    ]
    depts: dict[str, Department] = {}
    for code, name in dept_specs:
        d = Department.objects.filter(code=code).first() or Department.objects.filter(name=name).first()
        if not d:
            d = Department.objects.create(code=code, name=name)
        depts[code] = d

    pos_titles = [
        "Secondary School Principal IV",
        "Head Teacher III",
        "Master Teacher I",
        "Master Teacher II",
        "Teacher III",
        "Teacher II",
        "Teacher I",
        "ICT Systems Coordinator",
        "Administrative Officer II",
    ]
    positions: dict[str, PositionTitle] = {}
    for title in pos_titles:
        p, _ = PositionTitle.objects.get_or_create(title=title)
        positions[title] = p

    # 3. Buildings
    buildings: dict[str, Building] = {}
    for b_name in ("Main Wing", "Innovation Wing", "Senior High Building"):
        b, _ = Building.objects.get_or_create(name=b_name)
        buildings[b_name] = b

    # 4. Grade Levels (Grade 7 through Grade 12)
    grades: dict[int, GradeLevel] = {}
    for lvl in range(7, 13):
        stage = "SHS" if lvl >= 11 else "JHS"
        gl, created = GradeLevel.objects.get_or_create(
            level_number=lvl,
            defaults={"code": f"G{lvl}", "name": f"Grade {lvl}", "stage": stage},
        )
        if not created and gl.stage != stage:
            gl.stage = stage
            gl.save(update_fields=["stage"])
        grades[lvl] = gl

    # 5. Realistic Filipino Users & Teachers (all usernames: as<lastname>, password: AS666666)
    existing_user_updates = {
        "asdelacruz": ("Ramon", "Dela Cruz", "Valdez", "ADMIN", "ADMIN", "ICT Systems Coordinator", True),
        "asreyes": ("Elena", "Reyes", "Mendoza", "PRINCIPAL", "ADMIN", "Secondary School Principal IV", True),
        "asbaculio": ("Marites", "Baculio", "Castro", "DEPT_HEAD", "SCI", "Head Teacher III", True),
        "asaquino": ("Jerome", "Aquino", "Villanueva", "TEACHER", "ENG", "Teacher II", True),
        "asnavarro": ("Kenneth", "Navarro", "Pascual", "ADMIN", "ICT", "ICT Systems Coordinator", False),
        "assalcedo": ("Lourdes", "Salcedo", "Garcia", "PRINCIPAL", "ADMIN", "Secondary School Principal IV", False),
        "assantos": ("Marco", "Santos", "Lim", "TEACHER", "STEM", "Teacher II", True),
        "asvillanueva": ("Clarissa", "Villanueva", "Dalisay", "DEPT_HEAD", "SCI", "Head Teacher III", True),
        "asalvarez": ("Rosa", "Alvarez", "Mercado", "TEACHER", "FIL", "Teacher III", True),
    }

    for uname, (fn, ln, mn, role, dept_code, pos_name, can_teach) in existing_user_updates.items():
        user = User.objects.filter(username=uname).first()
        if not user:
            continue
        user.first_name = fn
        user.last_name = ln
        if not user.email:
            user.email = f"{uname}@deped-r10.edu.ph"
        user.set_password("AS666666")
        user.save()

        up, _ = UserProfile.objects.get_or_create(user=user, defaults={"role": role})
        if up.role != role:
            up.role = role
            up.save(update_fields=["role"])

        tp = TeacherProfile.objects.filter(user=user).first()
        if tp:
            tp.middle_name = mn
            tp.department = depts[dept_code]
            tp.position = positions[pos_name]
            tp.can_handle_classes = can_teach
            if not tp.contact_number:
                tp.contact_number = generate_phone(user.id + 100)
            if not tp.photo or not os.path.exists(tp.photo.path):
                tp.photo = generate_portrait_avatar("teachers", tp.employee_id, f"{fn} {ln}", role)
            tp.save()

    school_admin_user = User.objects.filter(username="asdomo").first()
    if school_admin_user:
        school_admin_user.set_password("AS666666")
        school_admin_user.save(update_fields=["password"])
        tp_sa = TeacherProfile.objects.filter(user=school_admin_user).first()
        if tp_sa and (not tp_sa.photo or not os.path.exists(tp_sa.photo.path)):
            tp_sa.photo = generate_portrait_avatar("teachers", tp_sa.employee_id, tp_sa.full_name, "ADMIN")
            tp_sa.save(update_fields=["photo"])

    # Dedicated Filipino advisers & subject teachers for Macasandig NHS (Grades 7-12)
    school_teachers = [
        ("asmendoza", "EMP-2026-011", "Arnel", "Bautista", "Mendoza", "TEACHER", "FIL", "Teacher II", True),
        ("astagupa", "EMP-2026-012", "Jocelyn", "Ramos", "Tagupa", "TEACHER", "ENG", "Teacher III", True),
        ("ascagampang", "EMP-2026-013", "Roderick", "Torres", "Cagampang", "TEACHER", "STEM", "Master Teacher I", True),
        ("aspacana", "EMP-2026-014", "Ma. Theresa", "Soriano", "Pacana", "TEACHER", "SCI", "Teacher III", True),
        ("aslagrada", "EMP-2026-015", "Dennis", "Panganiban", "Lagrada", "TEACHER", "ICT", "Teacher II", True),
        ("asneri", "EMP-2026-016", "Cristina", "Flores", "Neri", "DEPT_HEAD", "ABM", "Master Teacher II", True),
        ("asroa", "EMP-2026-018", "Grace Ann", "Lagrada", "Roa", "TEACHER", "ICT", "Teacher III", True),
        ("ascaballes", "EMP-2026-020", "Kristine Joy", "Morales", "Caballes", "TEACHER", "MAPEH", "Teacher I", True),
        ("aspascual", "EMP-2026-022", "Nadine Mae", "Chavez", "Pascual", "TEACHER", "ADMIN", "Administrative Officer II", False),
    ]

    for idx, (uname, emp_id, fn, mn, ln, role, dept_code, pos_name, can_teach) in enumerate(school_teachers, start=1):
        user, created = User.objects.get_or_create(
            username=uname,
            defaults={
                "first_name": fn,
                "last_name": ln,
                "email": f"{uname}@deped-r10.edu.ph",
                "is_active": True,
            },
        )
        user.first_name = fn
        user.last_name = ln
        user.email = f"{uname}@deped-r10.edu.ph"
        user.is_active = True
        user.set_password("AS666666")
        user.save()

        UserProfile.objects.update_or_create(
            user=user,
            defaults={"role": role, "onboarding_completed": True, "onboarding_version": 1},
        )

        tp = TeacherProfile.objects.filter(user=user).first()
        photo_rel = generate_portrait_avatar("teachers", emp_id, f"{fn} {ln}", role)
        if not tp:
            tp = TeacherProfile.objects.create(
                user=user,
                employee_id=emp_id,
                middle_name=mn,
                department=depts[dept_code],
                position=positions[pos_name],
                contact_number=generate_phone(500 + idx),
                can_handle_classes=can_teach,
                photo=photo_rel,
            )
        else:
            tp.middle_name = mn
            tp.department = depts[dept_code]
            tp.position = positions[pos_name]
            tp.can_handle_classes = can_teach
            if not tp.contact_number:
                tp.contact_number = generate_phone(500 + idx)
            if not tp.photo or not os.path.exists(tp.photo.path):
                tp.photo = photo_rel
            tp.save()

    teachers_by_username: dict[str, TeacherProfile] = {
        tp.user.username: tp
        for tp in TeacherProfile.objects.select_related("user").all()
    }

    # Update SchoolSettings with official Macasandig NHS (DepEd School ID 315410) metadata
    school_settings = SchoolSettings.objects.first()
    if school_settings:
        school_settings.school_id = "315410"
        school_settings.school_name = "Macasandig National High School"
        school_settings.division_ref = div_ref
        school_settings.active_school_year = active_sy
        school_settings.superintendent_name = "Dr. Cherry Mae L. Limbaco, CESO V"
        school_settings.address = "Upper Tibasak, Macasandig, Cagayan de Oro City, 9000 Misamis Oriental"
        school_settings.email = "315410@deped.gov.ph"
        if "asreyes" in teachers_by_username:
            school_settings.principal_teacher = teachers_by_username["asreyes"]
        school_settings.save()

    # 6. Keep ONLY the 6 Macasandig NHS Sections (1 per Grade Level, Grade 7-12)
    section_plan = build_section_plan()
    keep_keys = {(spec["grade_num"], spec["name"]) for spec in section_plan}

    # Remove any extra sections from prior seed runs so exactly 1 section exists per grade level
    for existing_sec in Section.objects.filter(school_year=active_sy).select_related("grade_level"):
        if (existing_sec.grade_level.level_number, existing_sec.name) not in keep_keys:
            existing_sec.delete()

    sections_by_key: dict[tuple[int, str], Section] = {}
    for spec in section_plan:
        Room.objects.get_or_create(
            name=spec["room"],
            defaults={
                "building": buildings[spec["building"]],
                "capacity": 45,
                "room_type": "LABORATORY" if "Workshop" in spec["room"] else "LECTURE",
                "is_active": True,
            },
        )
        gl = grades[spec["grade_num"]]
        adviser = teachers_by_username.get(spec["adviser_username"])
        sec, _ = Section.objects.update_or_create(
            school_year=active_sy,
            grade_level=gl,
            name=spec["name"],
            defaults={
                "code": f"G{spec['grade_num']}-{spec['name'].split()[0].upper()}"[:50],
                "adviser": adviser,
                "room_name": spec["room"],
                "curriculum_type": spec["curriculum_type"],
                "shs_track": spec["shs_track"],
                "shs_strand_or_cluster": spec["shs_strand_or_cluster"],
                "track_strand": spec["track_strand"],
                "term_semester": spec["term_semester"],
                "capacity": 45,
                "is_active": True,
            },
        )
        sections_by_key[(spec["grade_num"], spec["name"])] = sec

    # 7. DepEd K-12 JHS & Macasandig NHS SHS (Academic - GAS & TVL) Subjects
    subject_specs = [
        # Grade 7
        ("MATH-07", "Mathematics 7", 7, "Core"),
        ("ENG-07", "English 7", 7, "Core"),
        ("SCI-07", "Science 7", 7, "Core"),
        ("FIL-07", "Filipino 7", 7, "Core"),
        # Grade 8
        ("MATH-08", "Mathematics 8", 8, "Core"),
        ("ENG-08", "English 8", 8, "Core"),
        ("SCI-08", "Integrated Science 8", 8, "Core"),
        ("AP-08", "Araling Panlipunan 8", 8, "Core"),
        # Grade 9
        ("MATH-09", "Mathematics 9", 9, "Core"),
        ("ENG-09", "English 9", 9, "Core"),
        ("SCI-09", "Science 9", 9, "Core"),
        ("FIL-09", "Filipino 9", 9, "Core"),
        # Grade 10
        ("MATH-10", "Mathematics 10", 10, "Core"),
        ("ENG-10", "English 10", 10, "Core"),
        ("SCI-10", "Science 10", 10, "Core"),
        ("ICT-10", "TLE / Applied Computing 10", 10, "Applied"),
        # Grade 11 (SHS Academic - GAS)
        ("SHS-ORALCOM", "Oral Communication in Context", 11, "Core"),
        ("SHS-GENMATH", "General Mathematics", 11, "Core"),
        ("GAS-ORGMAN", "Organization and Management (GAS)", 11, "Specialized"),
        ("GAS-HUMAN1", "Humanities 1 - Creative Writing (GAS)", 11, "Specialized"),
        # Grade 12 (SHS TVL - Home Economics & ICT)
        ("SHS-EAPP12", "English for Academic & Professional Purposes", 12, "Applied"),
        ("SHS-PRACRES2", "Practical Research 2", 12, "Applied"),
        ("TVL-HE12", "Bread, Pastry & Home Economics NC II (TVL)", 12, "Specialized"),
        ("TVL-CSS12", "Computer Systems Servicing NC II (TVL)", 12, "Specialized"),
    ]
    subjects_by_code: dict[str, Subject] = {}
    for code, title, gnum, cat in subject_specs:
        sub, _ = Subject.objects.update_or_create(
            code=code,
            defaults={"title": title, "grade_level": grades[gnum], "subject_category": cat, "units": 1},
        )
        subjects_by_code[code] = sub

    # 8. Conflict-Free Class Periods across all 6 sections (4 weekday periods/section = 24 periods)
    ClassPeriod.objects.all().delete()

    time_slots = [
        (time(7, 30), time(8, 30)),
        (time(8, 30), time(9, 30)),
        (time(9, 45), time(10, 45)),
        (time(10, 45), time(11, 45)),
        (time(13, 0), time(14, 0)),
        (time(14, 0), time(15, 0)),
    ]

    section_subject_map = {
        (7, "Newton"): [
            ("MATH-07", "assantos"),
            ("ENG-07", "asaquino"),
            ("SCI-07", "aspacana"),
            ("FIL-07", "asmendoza"),
        ],
        (8, "Rizal"): [
            ("SCI-08", "asvillanueva"),
            ("ENG-08", "astagupa"),
            ("MATH-08", "ascagampang"),
            ("AP-08", "ascaballes"),
        ],
        (9, "Luna"): [
            ("MATH-09", "ascagampang"),
            ("SCI-09", "aspacana"),
            ("ENG-09", "astagupa"),
            ("FIL-09", "asmendoza"),
        ],
        (10, "Curie"): [
            ("ENG-10", "asalvarez"),
            ("ICT-10", "aslagrada"),
            ("SCI-10", "asbaculio"),
            ("MATH-10", "assantos"),
        ],
        (11, "GAS - Mabini"): [
            ("SHS-GENMATH", "asneri"),
            ("GAS-ORGMAN", "asneri"),
            ("SHS-ORALCOM", "ascaballes"),
            ("GAS-HUMAN1", "asaquino"),
        ],
        (12, "TVL - Jacinto"): [
            ("TVL-HE12", "asroa"),
            ("TVL-CSS12", "aslagrada"),
            ("SHS-EAPP12", "astagupa"),
            ("SHS-PRACRES2", "asbaculio"),
        ],
    }

    teaching_pool = [tp for tp in teachers_by_username.values() if tp.can_handle_classes]
    teacher_busy: dict[int, list[tuple[set[int], time, time]]] = {}
    section_busy: dict[int, list[tuple[set[int], time, time]]] = {}
    weekday_set = expand_schedule_days("ALL_WEEKDAYS")

    def has_overlap(busy_list, days, s_t, e_t) -> bool:
        return any((d & days) and (s_t < oe and e_t > os_) for d, os_, oe in busy_list)

    created_periods: list[ClassPeriod] = []
    for key, subj_pairs in section_subject_map.items():
        sec = sections_by_key[key]
        sec_slots = section_busy.setdefault(sec.id, [])
        for subj_code, pref_username in subj_pairs:
            subj = subjects_by_code[subj_code]
            pref_teacher = teachers_by_username.get(pref_username)
            chosen_slot = None
            chosen_teacher = None

            candidates = ([pref_teacher] if pref_teacher and pref_teacher.can_handle_classes else []) + [
                t for t in teaching_pool if not pref_teacher or t.id != pref_teacher.id
            ]
            for teacher in candidates:
                t_slots = teacher_busy.setdefault(teacher.id, [])
                for s_t, e_t in time_slots:
                    if not has_overlap(sec_slots, weekday_set, s_t, e_t) and not has_overlap(
                        t_slots, weekday_set, s_t, e_t
                    ):
                        chosen_slot = (s_t, e_t)
                        chosen_teacher = teacher
                        break
                if chosen_slot:
                    break

            assert chosen_slot and chosen_teacher, f"Could not schedule {subj_code} for {sec}"
            s_t, e_t = chosen_slot
            sec_slots.append((weekday_set, s_t, e_t))
            teacher_busy.setdefault(chosen_teacher.id, []).append((weekday_set, s_t, e_t))

            created_periods.append(
                ClassPeriod(
                    schedule_code=f"MNHS-{sec.id}-{subj.code}"[:64],
                    section=sec,
                    subject=subj,
                    teacher=chosen_teacher,
                    day_of_week="ALL_WEEKDAYS",
                    term_semester=sec.term_semester,
                    start_time=s_t,
                    end_time=e_t,
                    is_active=True,
                )
            )

    ClassPeriod.objects.bulk_create(created_periods)

    # 9. Seed Exactly 40 Active Filipino Students per Section (6 sections x 40 = 240 students)
    Enrollment.objects.filter(section__school_year=active_sy).delete()
    Student.objects.all().delete()

    cdo_locations = [
        AddressLocation.objects.get_or_create(
            barangay=brgy,
            municipality_city="Cagayan de Oro City",
            province="Misamis Oriental",
        )[0]
        for brgy in MACASANDIG_CDO_BARANGAYS
    ]

    used_full_names: set[tuple[str, str, str]] = set()
    student_counter = 0
    all_enrollments: list[Enrollment] = []

    for sec_idx, spec in enumerate(section_plan):
        sec = sections_by_key[(spec["grade_num"], spec["name"])]
        grade_num = spec["grade_num"]
        base_birth_year = 2020 - grade_num

        for slot_idx in range(40):
            student_counter += 1
            gender = "Male" if slot_idx < 20 else "Female"
            first_pool = BOY_FIRST_NAMES if gender == "Male" else GIRL_FIRST_NAMES

            attempt = 0
            while True:
                fn = first_pool[(student_counter * 7 + sec_idx * 13 + attempt) % len(first_pool)]
                ln = FILIPINO_SURNAMES[(student_counter * 11 + sec_idx * 5 + attempt * 3) % len(FILIPINO_SURNAMES)]
                mn = FILIPINO_SURNAMES[(student_counter * 17 + sec_idx * 9 + attempt * 5 + 23) % len(FILIPINO_SURNAMES)]
                if mn == ln:
                    mn = FILIPINO_SURNAMES[(FILIPINO_SURNAMES.index(mn) + 7) % len(FILIPINO_SURNAMES)]
                combo = (fn, mn, ln)
                if combo not in used_full_names:
                    used_full_names.add(combo)
                    break
                attempt += 1

            # 12-digit DepEd Region X LRN
            lrn = f"127901{grade_num:02d}{student_counter:04d}"

            birth_year = base_birth_year + (1 if (slot_idx % 3 == 0) else 0)
            birth_month = ((student_counter * 5 + sec_idx) % 12) + 1
            birth_day = ((student_counter * 7 + slot_idx) % 28) + 1
            bdate = date(birth_year, birth_month, birth_day)

            father_first = FATHER_FIRST_NAMES[(student_counter * 3 + sec_idx) % len(FATHER_FIRST_NAMES)]
            mother_first = MOTHER_FIRST_NAMES[(student_counter * 5 + sec_idx) % len(MOTHER_FIRST_NAMES)]
            father_name = f"{father_first} {ln}"
            mother_maiden = f"{mother_first} {mn}"
            guardian_is_mother = (slot_idx % 4) != 0
            guardian_name = mother_maiden if guardian_is_mother else father_name
            guardian_rel = "Mother" if guardian_is_mother else "Father"

            loc = cdo_locations[(student_counter + sec_idx) % len(cdo_locations)]
            house_num = 10 + ((student_counter * 19) % 240)
            street = MACASANDIG_STREETS[(student_counter + sec_idx * 2) % len(MACASANDIG_STREETS)]

            tag_label = f"G{grade_num} {spec['name'].split()[0]}"
            photo_rel = generate_portrait_avatar("students", lrn, f"{fn} {ln}", tag_label)

            stu = Student.objects.create(
                lrn=lrn,
                first_name=fn,
                middle_name=mn,
                last_name=ln,
                gender=gender,
                birth_date=bdate,
                mother_tongue=MOTHER_TONGUES[student_counter % len(MOTHER_TONGUES)],
                ethnic_group=ETHNIC_GROUPS[student_counter % len(ETHNIC_GROUPS)],
                religion=RELIGIONS[student_counter % len(RELIGIONS)],
                house_street_sitio=f"Blk {(student_counter % 12) + 1} Lot {house_num}, {street}",
                location=loc,
                father_name=father_name,
                mother_maiden_name=mother_maiden,
                guardian_name=guardian_name,
                guardian_relationship=guardian_rel,
                guardian_contact=generate_phone(2000 + student_counter),
                photo=photo_rel,
                is_active=True,
            )

            is_transfer = slot_idx == 39
            is_cct = (slot_idx % 5) == 0
            enr = Enrollment.objects.create(
                student=stu,
                section=sec,
                status="TRANSFERRED_IN" if is_transfer else "ENROLLED",
                promotion_status="IN_PROGRESS",
                enrolled_date=date(2026, 6, 22) if is_transfer else date(2026, 6, 15),
                enrollment_type="TRANSFERRED_IN" if is_transfer else "REGULAR",
                transferred_school="Cagayan de Oro National High School" if is_transfer else "",
                is_cct_recipient=is_cct,
                cct_id_number=f"R10-CDO-{student_counter:05d}" if is_cct else "",
            )
            all_enrollments.append(enr)

    # 10. Seed Recent 5-Weekday Student Attendance & Teacher DTR
    today = timezone.localdate()
    school_days: list[date] = []
    cursor = today
    while len(school_days) < 5:
        if cursor.isoweekday() <= 5:
            school_days.append(cursor)
        cursor -= timedelta(days=1)
    school_days.reverse()

    local_tz = timezone.get_current_timezone()
    periods_by_section: dict[int, list[ClassPeriod]] = {}
    for cp in ClassPeriod.objects.filter(is_active=True).select_related("section", "teacher"):
        periods_by_section.setdefault(cp.section_id, []).append(cp)

    daily_att_rows: list[DailyAttendance] = []
    class_att_rows: list[ClassAttendance] = []

    for day in school_days:
        for idx, enr in enumerate(all_enrollments):
            sec_periods = periods_by_section.get(enr.section_id, [])
            adviser = enr.section.adviser
            roll = (idx * 13 + day.day * 7) % 100
            if roll < 86:
                st_status = "PRESENT"
                in_time = time(7, 15 + (idx % 14))
            elif roll < 93:
                st_status = "LATE"
                in_time = time(7, 36 + (idx % 18))
            elif roll < 98:
                st_status = "ABSENT"
                in_time = None
            else:
                st_status = "EXCUSED"
                in_time = None

            daily_att_rows.append(
                DailyAttendance(
                    enrollment=enr,
                    attendance_date=day,
                    time_in=in_time,
                    status=st_status,
                    recorded_by=adviser,
                )
            )

            if sec_periods and st_status in ("PRESENT", "LATE"):
                first_period = sec_periods[0]
                scan_dt = timezone.make_aware(
                    datetime.combine(day, in_time or first_period.start_time), local_tz
                )
                class_att_rows.append(
                    ClassAttendance(
                        enrollment=enr,
                        class_period=first_period,
                        attendance_date=day,
                        scanned_at=scan_dt,
                        status=st_status,
                        scan_method="QR",
                        recorded_by=first_period.teacher or adviser,
                        synced_at=scan_dt,
                    )
                )

    DailyAttendance.objects.bulk_create(daily_att_rows, ignore_conflicts=True, batch_size=500)
    ClassAttendance.objects.bulk_create(class_att_rows, ignore_conflicts=True, batch_size=500)

    TeacherDailyAttendance.objects.filter(attendance_date__in=school_days).delete()
    tda_rows: list[TeacherDailyAttendance] = []
    for day in school_days:
        for t_idx, tp in enumerate(teachers_by_username.values()):
            in_min = 10 + (t_idx % 18)
            is_late = (t_idx + day.day) % 11 == 0
            t_in = timezone.make_aware(
                datetime.combine(day, time(7, 42 if is_late else in_min)), local_tz
            )
            t_out = timezone.make_aware(
                datetime.combine(day, time(17, 2 + (t_idx % 15))), local_tz
            )
            tda_rows.append(
                TeacherDailyAttendance(
                    teacher=tp,
                    boundary=active_boundary,
                    attendance_date=day,
                    time_in=t_in,
                    time_out=t_out,
                    checkin_latitude=active_boundary.center_latitude,
                    checkin_longitude=active_boundary.center_longitude,
                    checkout_latitude=active_boundary.center_latitude,
                    checkout_longitude=active_boundary.center_longitude,
                    face_verified_on_device=True,
                    status="LATE" if is_late else "ON_TIME",
                )
            )
    TeacherDailyAttendance.objects.bulk_create(tda_rows, ignore_conflicts=True)

    cache.clear()

    print("=" * 72)
    print("MACASANDIG NATIONAL HIGH SCHOOL (DEPED REGION X - 315410) SEEDED")
    print("=" * 72)
    print(f"Grade Levels      : {GradeLevel.objects.count()} (Grades 7-12)")
    print(f"Active Sections   : {Section.objects.filter(school_year=active_sy, is_active=True).count()} (1 per grade level)")
    print(f"Subjects          : {Subject.objects.count()}")
    print(f"Class Periods     : {ClassPeriod.objects.filter(is_active=True).count()}")
    print(f"Users / Teachers  : {User.objects.count()} users / {TeacherProfile.objects.count()} teacher profiles")
    print(f"Students          : {Student.objects.count()} (Active Enrollments: {Enrollment.objects.filter(status__in=['ENROLLED', 'TRANSFERRED_IN']).count()})")
    print(f"Daily Attendance  : {DailyAttendance.objects.count()} records across {len(school_days)} weekdays")
    print(f"Teacher DTR Logs  : {TeacherDailyAttendance.objects.count()} records")
    for sec in Section.objects.filter(school_year=active_sy).select_related("grade_level", "adviser__user").order_by("grade_level__level_number", "name"):
        cnt = sec.enrollments.filter(status__in=["ENROLLED", "TRANSFERRED_IN"]).count()
        males = sec.enrollments.filter(status__in=["ENROLLED", "TRANSFERRED_IN"], student__gender="Male").count()
        females = sec.enrollments.filter(status__in=["ENROLLED", "TRANSFERRED_IN"], student__gender="Female").count()
        track_info = f" | {sec.track_strand}" if sec.shs_track else ""
        print(f"  - {sec.grade_level.name} - {sec.name}{track_info}: {cnt} students ({males}M/{females}F) | Adviser: {sec.adviser.full_name if sec.adviser else 'None'}")


if __name__ == "__main__":
    run_seed()
