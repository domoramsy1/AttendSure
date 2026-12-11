# AttendSure Backend - Common Pagination
# File: D:\AttendSure\backend\common\pagination.py

from rest_framework.pagination import PageNumberPagination
from rest_framework.response import Response


class StandardPagination(PageNumberPagination):
    page_size = 25
    page_size_query_param = "page_size"
    max_page_size = 500

    def get_page_size(self, request):
        raw = str(request.query_params.get(self.page_size_query_param, "")).strip().upper()
        if raw in ("ALL", "MAX"):
            return self.max_page_size
        return super().get_page_size(request)

    def get_paginated_response(self, data):
        return Response({
            "count": self.page.paginator.count,
            "total_pages": self.page.paginator.num_pages,
            "current_page": self.page.number,
            "page_size": self.get_page_size(self.request),
            "next": self.get_next_link(),
            "previous": self.get_previous_link(),
            "results": data,
        })
